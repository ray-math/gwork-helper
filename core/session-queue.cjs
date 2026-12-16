'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { getSessionQuarantinePath } = require('./session-state.cjs');
const { getRuntimeStateRoot } = require('./runtime-state.cjs');

const PHASES = new Set(['queued', 'lock', 'input', 'connect', 'workflow', 'verify', 'complete', 'stopped', 'cancel', 'cancellation', 'release']);
const STATUSES = new Set(['waiting', 'running', 'complete', 'stopped', 'uncertain']);
const DISPLAY_OPERATIONS = new Map([
  ['show-main', '공유 창 연결을 준비 중입니다. status로 확인하세요.'],
]);
const QUEUE_BUSY_SUMMARY = '다른 나이스 작업이 진행 중입니다. 도우미가 열어 둔 나이스 창이 있으면 작업을 마치고 창을 닫은 뒤 다시 실행해 주세요.';
const fail = (code, owner) => Object.assign(new Error(code), { code, ...(owner ? { owner } : {}) });
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const read = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
function validOwner(value) {
  return value && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.id === 'string' && /^[a-f0-9-]{36}$/.test(value.id);
}
function safeOwner(value) {
  if (!validOwner(value)) return undefined;
  return {
    pid: value.pid, id: value.id,
    ...(Number.isFinite(value.startedAt) ? { startedAt: value.startedAt } : {}),
    ...((DISPLAY_OPERATIONS.has(value.operation)) ? { operation: value.operation } : {}),
    ...(PHASES.has(value.phase) ? { phase: value.phase } : {}),
    ...(STATUSES.has(value.status) ? { status: value.status } : {})
  };
}
function writeExclusive(filename, value) {
  const fd = fs.openSync(filename, 'wx');
  try { fs.writeFileSync(fd, JSON.stringify(value)); } finally { fs.closeSync(fd); }
}
function atomicWrite(filename, value) {
  const temporary = filename + '.' + crypto.randomUUID() + '.tmp';
  try { writeExclusive(temporary, value); fs.renameSync(temporary, filename); }
  finally { try { fs.unlinkSync(temporary); } catch {} }
}

// One shared runner.lock serializes authenticated sessions.
// Queue wait consumes its own bounded budget, before any browser work begins.
function acquireQueue(root, options = {}) {
  const { waitMs = 30000, pid = process.pid, operation, now = Date.now, isAlive = alive, sleep = pause, pollMs = 50,
    bootTime = () => Date.now() - os.uptime() * 1000 } = options;
  if (!Number.isFinite(waitMs) || waitMs < 0 || waitMs > 300000 || !Number.isSafeInteger(pid) || pid < 1) throw fail('QUEUE_OPTIONS_INVALID');
  const started = now(), deadline = started + waitMs;
  const directory = path.join(getRuntimeStateRoot(root), 'private'), queue = path.join(directory, 'queue');
  fs.mkdirSync(queue, { recursive: true });
  const filename = path.join(directory, 'runner.lock');
  const checkQuarantine = () => {
    const quarantine = getSessionQuarantinePath(root, options.transport);
    if (fs.existsSync(quarantine)) throw fail('SESSION_CANCELLATION_UNCONFIRMED');
  };
  checkQuarantine();
  const gate = path.join(queue, 'admission.lock'), counter = path.join(queue, 'sequence.json');
  const owner = safeOwner({ pid, id: crypto.randomUUID(), startedAt: started, operation, phase: 'lock', status: 'running' });
  let ticket, latestOwner, gateHeld = false;
  const wait = () => {
    const currentTime = now();
    if (currentTime >= deadline) {
      throw Object.assign(fail('QUEUE_WAIT_TIMEOUT', latestOwner), {
        queueWaitMs: currentTime - started,
        summary: DISPLAY_OPERATIONS.get(latestOwner?.operation) || QUEUE_BUSY_SUMMARY
      });
    }
    sleep(Math.max(1, Math.min(50, pollMs, deadline - currentTime)));
  };
  // A wx writer may be between creating the file and writing its JSON. Allow a
  // short read-only grace period; malformed state is never deleted or reclaimed.
  const lockOwner = () => {
    let value;
    for (let attempt = 0; attempt < 5; attempt++) {
      try { value = read(filename); if (!validOwner(value)) throw fail('LOCK_UNAVAILABLE'); return value; }
      catch (e) {
        if (e.code === 'ENOENT') return null;
        if (attempt === 4 || now() >= deadline) throw fail('LOCK_UNAVAILABLE');
        sleep(Math.max(1, Math.min(10, deadline - now())));
      }
    }
  };
  const inspect = (allowDisplayRecovery = false) => {
    const current = lockOwner();
    latestOwner = current ? safeOwner(current) : undefined;
    if (current && !isAlive(current.pid)) {
      // Leave some margin for the resolution of the system uptime reading.
      if (!allowDisplayRecovery || operation !== 'show-main' || current.operation !== 'show-main'
        || current.phase !== 'lock' || current.status !== 'running'
        || !(current.startedAt > 0 && Number.isFinite(current.startedAt) && current.startedAt < bootTime() - 2000)) {
        throw fail('PREVIOUS_RUN_INTERRUPTED', latestOwner);
      }
      checkQuarantine();
      // Recheck under the admission gate before retiring the shared pathname.
      if (gateHeld) {
        const archive = path.join(directory, `runner.interrupted.${crypto.randomUUID()}.lock`);
        try { fs.renameSync(filename, archive); }
        catch { throw fail('LOCK_UNAVAILABLE', latestOwner); }
      }
      return null;
    }
    checkQuarantine();
    const displaySummary = DISPLAY_OPERATIONS.get(latestOwner?.operation);
    // Concurrent show-main requests get a short grace period for the owner's
    // window activation listener to start.
    if (displaySummary && !(operation === 'show-main' && latestOwner.operation === 'show-main')) {
      throw Object.assign(fail('NEIS_DISPLAY_SESSION_ACTIVE', latestOwner), {
        queueWaitMs: now() - started,
        summary: displaySummary
      });
    }
    return current;
  };
  const cleanup = () => { if (ticket) try { fs.unlinkSync(ticket); } catch {} };
  try {
    inspect(true);
    // Serial admission allocates monotonic sequence numbers, including requests
    // arriving during the same millisecond. It performs no browser operations.
    while (!gateHeld) {
      try { writeExclusive(gate, owner); gateHeld = true; }
      catch (e) {
        if (e.code !== 'EEXIST') throw fail('QUEUE_UNAVAILABLE');
        let previous;
        try { previous = read(gate); } catch { wait(); continue; }
        if (!validOwner(previous)) throw fail('QUEUE_STATE_INVALID');
        // Unlike unique tickets, a gate path can be replaced by a new owner.
        // Never unlink a stale shared pathname after a separate ownership read.
        if (!isAlive(previous.pid)) throw fail('QUEUE_STATE_INVALID');
        wait();
      }
    }
    try {
      inspect(true);
      let sequence = 0;
      try { sequence = read(counter).sequence; } catch (e) { if (e.code !== 'ENOENT') throw fail('QUEUE_STATE_INVALID'); }
      if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= Number.MAX_SAFE_INTEGER) throw fail('QUEUE_STATE_INVALID');
      sequence++;
      atomicWrite(counter, { sequence });
      ticket = path.join(queue, String(sequence).padStart(16, '0') + '-' + owner.id + '.ticket.json');
      atomicWrite(ticket, { ...owner, phase: 'queued', status: 'waiting' });
    } finally {
      if (gateHeld) { try { if (read(gate).id === owner.id) fs.unlinkSync(gate); } finally { gateHeld = false; } }
    }
    for (;;) {
      const current = inspect();
      const tickets = fs.readdirSync(queue).filter(name => /^\d{16}-[a-f0-9-]{36}\.ticket\.json$/.test(name)).sort();
      let head;
      for (const name of tickets) {
        const full = path.join(queue, name);
        let contender;
        try { contender = read(full); } catch (e) { if (e.code === 'ENOENT') continue; throw fail('QUEUE_STATE_INVALID'); }
        if (!validOwner(contender)) throw fail('QUEUE_STATE_INVALID');
        if (!isAlive(contender.pid)) {
          if (current && current.id === contender.id) throw fail('PREVIOUS_RUN_INTERRUPTED', safeOwner(current));
          try { fs.unlinkSync(full); } catch (e) { if (e.code !== 'ENOENT') throw fail('QUEUE_UNAVAILABLE'); }
          continue;
        }
        head = full; break;
      }
      if (head === ticket && !current) {
        checkQuarantine();
        try { writeExclusive(filename, owner); }
        catch (e) { if (e.code === 'EEXIST') { wait(); continue; } throw fail('LOCK_UNAVAILABLE'); }
        cleanup();
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          try { if (read(filename).id === owner.id) fs.unlinkSync(filename); } catch {}
        };
        release.waitMs = now() - started;
        release.owner = { ...owner };
        release.update = metadata => {
          if (released) return;
          if (metadata && PHASES.has(metadata.phase)) owner.phase = metadata.phase;
          if (metadata && STATUSES.has(metadata.status)) owner.status = metadata.status;
          let currentOwner;
          try { currentOwner = read(filename); } catch { throw fail('LOCK_UNAVAILABLE'); }
          if (currentOwner.id !== owner.id) throw fail('LOCK_OWNER_CHANGED');
          atomicWrite(filename, owner);
          release.owner = { ...owner };
        };
        return release;
      }
      wait();
    }
  } catch (error) { cleanup(); throw error; }
}
module.exports = { acquireQueue, safeOwner };



