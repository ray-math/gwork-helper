'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function check(ok){if(!ok)throw Error('GWORK_UNSAFE_PATH_OR_CHANGED_FILES');}
function safe(base,relative){
  let p=base;
  for(const part of ['',...relative.split('/')]){
    check(!part||/^[\w.-]+$/.test(part)&&!['.','..'].includes(part));
    p=path.join(p,part);
    const st=fs.lstatSync(p,{throwIfNoEntry:false});
    check(!st||!st.isSymbolicLink()&&(st.isDirectory()||st.isFile()&&st.nlink===1));
  }
  return p;
}
function manage(root,op,stage,local=process.env.LOCALAPPDATA){
  const file=k=>safe(root,k),priv=k=>file('private/'+k);
  const manifest=file('distribution.json'),old=read(manifest);
  check(read(file('package.json')).name==='gwork-helper'&&['Reset','Remove','Update'].includes(op));
  check(!fs.existsSync(priv('runtime-state.json')));
  if(fs.existsSync(priv('runner.lock'))){
    const {pid}=read(priv('runner.lock'));
    check(Number.isSafeInteger(pid)&&pid>0);
    try{process.kill(pid,0);throw Error('CLOSE_GWORK_EDGE');}catch(e){if(e.code!=='ESRCH')throw e;}
  }
  const managed=k=>/^(?:(?:scripts|services|skills|core|specs)\/|(?:package\.json|pnpm-lock\.yaml|gwork-helper\.cmd|AGENTS\.md|CLAUDE\.md|USER_GUIDE\.md|README\.md)$)/.test(k);
  const keys=Object.keys(old.files);
  check(keys.includes('scripts/manage.cjs'));
  if(op!=='Reset')for(const k of keys)check(managed(k)&&(!fs.existsSync(file(k))||hash(file(k))===old.files[k]));
  if(op==='Update'){
    const next=read(safe(stage,'distribution.json'));
    check(read(safe(stage,'package.json')).version===next.version);
    for(const [k,v] of Object.entries(next.files)){
      check(managed(k)&&hash(safe(stage,k))===v&&(!fs.existsSync(file(k))||keys.includes(k)));
    }
    const undo=new Map();
    try{
      for(const k of new Set([...keys,...Object.keys(next.files),'distribution.json'])){
        const dst=file(k);
        undo.set(dst,fs.existsSync(dst)?fs.readFileSync(dst):null);
        if(k!=='distribution.json'&&!Object.hasOwn(next.files,k)){fs.rmSync(dst,{force:true});continue;}
        fs.mkdirSync(path.dirname(dst),{recursive:true});
        fs.copyFileSync(safe(stage,k),dst);
      }
    }catch(e){for(const [dst,data] of undo)data?fs.writeFileSync(dst,data):fs.rmSync(dst,{force:true});throw e;}
    return;
  }
  const profile=priv('profile.json');
  if(fs.existsSync(profile)){
    const p=read(profile),owner=p.person?.name??p.profile?.name;
    check(typeof owner==='string'&&path.isAbsolute(local));
    const id=crypto.createHash('sha256').update(JSON.stringify([root,owner])).digest('hex').slice(0,24);
    const dir=safe(local,'gwork-helper/private/edge-'+id);
    fs.rmSync(dir,{recursive:true,force:true});
  }
  for(const dir of ['learning','forms','wxs-controls']){
    const folder=priv(dir);
    if(fs.existsSync(folder))for(const k of fs.readdirSync(folder))if(dir==='wxs-controls'?/^(?:Link|AutoSend)-[\w-]+\.txt$/.test(k):/^[\w.-]+\.json$/.test(k))fs.unlinkSync(priv(dir+'/'+k));
  }
  if(fs.existsSync(file('private')))for(const name of fs.readdirSync(file('private')))
    if(/^[0-9a-f]{32}\.dpapi$/i.test(name))fs.unlinkSync(priv(name));
  for(const k of ['login-secret.dpapi','consent.json','edge-profile.json','navigation-history.json','runner.lock','headless-session-quarantine.json','profile.json'])
    fs.rmSync(priv(k),{force:true});
  if(op==='Remove'){
    const deps=file('node_modules');
    if(fs.existsSync(deps)&&fs.existsSync(path.join(deps,'playwright','package.json')))fs.rmSync(deps,{recursive:true});
    for(const k of keys)fs.rmSync(file(k),{force:true});
    fs.unlinkSync(manifest);
    const dirs=new Set();
    for(const k of [...keys,'private/forms/x','private/learning/x','private/wxs-controls/x'])
      for(let d=path.posix.dirname(k);d!=='.';d=path.posix.dirname(d))dirs.add(d);
    for(const d of [...dirs].sort((a,b)=>b.length-a.length))if(fs.existsSync(file(d))&&!fs.readdirSync(file(d)).length)fs.rmdirSync(file(d));
  }
}
module.exports={manage};
if(require.main===module)manage(path.resolve(__dirname,'..'),process.argv[2],process.argv[3]);
