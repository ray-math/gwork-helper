'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SECRET_FILE = path.join(__dirname, '..', 'private', 'login-secret.dpapi');
const SCRIPT_FILE = path.join(__dirname, 'login-secret.ps1');

function secretError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function getStatus({ filePath = SECRET_FILE } = {}) {
  try {
    const stat = fs.statSync(filePath);
    return { exists: true, scope: 'WindowsCurrentUser', encrypted: true, updatedAt: stat.mtime.toISOString() };
  } catch (error) {
    if (error.code === 'ENOENT')
      return { exists: false, scope: 'WindowsCurrentUser', encrypted: true, updatedAt: null };
    throw secretError('SECRET_STATUS_FAILED');
  }
}

// Internal application API only. Never print, serialize, log, or pass its result
// through a command line. The returned string is necessarily live process memory.
function readSecret({ spawn = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'win32') throw secretError('SECRET_WINDOWS_REQUIRED');
  let result;
  try {
    result = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', SCRIPT_FILE, '-Action', 'internal-read'
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NEIS_LOGIN_SECRET_PIPE: 'node-captured-pipe' },
      timeout: 10000,
      maxBuffer: 16384
    });
  } catch (_) { throw secretError('SECRET_READ_FAILED'); }
  const stdout = result.stdout;
  const stderr = result.stderr;
  try {
    if (result.error || result.status !== 0) {
      const code = Buffer.isBuffer(stderr) ? stderr.toString('utf8').trim() : String(stderr || '').trim();
      throw secretError(['SECRET_NOT_CONFIGURED','SECRET_USER_SCOPE_UNAVAILABLE','SECRET_FILE_ACCESS_DENIED'].includes(code) ? code : 'SECRET_READ_FAILED');
    }
    const value = Buffer.isBuffer(stdout) ? stdout.toString('utf8') : String(stdout || '');
    if (!value || value.includes('\0') || value.length > 4096) throw secretError('SECRET_READ_FAILED');
    return value;
  } finally {
    if (Buffer.isBuffer(stdout)) stdout.fill(0);
    if (Buffer.isBuffer(stderr)) stderr.fill(0);
  }
}

function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === 'status')) return getStatus();
  throw secretError('SECRET_STATUS_ONLY');
}

module.exports = { getStatus, readSecret, SECRET_FILE };
if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(JSON.stringify({ ok: false, code: error.code || 'SECRET_OPERATION_FAILED' })); process.exitCode = 1; }
}
