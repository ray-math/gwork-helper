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
// Only import a unique block whose removal restores the old release hash.
function addedRules(bytes,expected){
  if(!expected||bytes.length>262144)return '';
  const text=bytes.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  if(text.includes('\uFFFD'))return '';
  const lines=text.split('\n'),matches=new Set();
  // Bound the quadratic search. Large files retain the linear append check.
  const small=lines.length<=128&&bytes.length<=16384;
  for(const newline of ['\n','\r\n']){
    const h=crypto.createHash('sha256');
    for(let i=0;i<lines.length;i++){
      for(let j=small?i+1:lines.length;j<=lines.length;j++){
        if(h.copy().update(lines.slice(j).join(newline)).digest('hex')!==expected)continue;
        matches.add(lines.slice(i,j).join('\n').trim());
        if(matches.size>1)return '';
      }
      h.update(lines[i]+newline);
    }
  }
  return [...matches][0]||'';
}
// Rename only a single legacy tree. Never merge two users' directories.
function manage(root,op,stage,local=process.env.LOCALAPPDATA){
  const priv=k=>safe(root,'private/'+k);
  check(!fs.existsSync(priv('runtime-state.json')));
  if(fs.existsSync(priv('runner.lock'))){
    const {pid}=read(priv('runner.lock'));
    check(Number.isSafeInteger(pid)&&pid>0);
    try{process.kill(pid,0);throw Error('CLOSE_GWORK_EDGE');}catch(e){if(e.code!=='ESRCH')throw e;}
  }
  if(op!=='Update')return apply(root,op,stage,local);
  const prior=safe(root,'local'),next=safe(root,'my');
  if(!fs.existsSync(prior))return apply(root,op,stage,local);
  check(fs.statSync(prior).isDirectory());
  if(fs.existsSync(next))throw Error('BOTH_LOCAL_AND_MY_EXIST');
  fs.renameSync(prior,next);
  try{return apply(root,op,stage,local);}
  catch(e){fs.renameSync(next,prior);throw e;}
}
function apply(root,op,stage,local){
  const file=k=>safe(root,k),priv=k=>file('private/'+k);
  const manifest=file('distribution.json'),old=read(manifest);
  check(read(file('package.json')).name==='gwork-helper'&&['Reset','Remove','Update'].includes(op));
  const managed=k=>/^(?:(?:scripts|services|skills|core|specs)\/|(?:package\.json|pnpm-lock\.yaml|gwork-helper\.cmd|AGENTS\.md|CLAUDE\.md|USER_GUIDE\.md|README\.md)$)/.test(k);
  const keys=Object.keys(old.files);
  check(keys.includes('scripts/manage.cjs'));
  if(op==='Remove')for(const k of keys)check(managed(k)&&(!fs.existsSync(file(k))||hash(file(k))===old.files[k]));
  if(op==='Update'){
    const next=read(safe(stage,'distribution.json'));
    const version=/^\d+\.\d+\.\d+$/;
    check(version.test(old.version)&&version.test(next.version));
    check(['package.json','scripts/install-gwork.ps1','scripts/maintain.ps1'].every(k=>Object.hasOwn(next.files,k)));
    const dirs=[root,stage].map(p=>fs.realpathSync(p).toLowerCase()+path.sep);
    check(!dirs[0].startsWith(dirs[1])&&!dirs[1].startsWith(dirs[0]));
    const pkg=read(safe(stage,'package.json'));
    check(pkg.name==='gwork-helper'&&pkg.version===next.version&&Object.hasOwn(next.files,'scripts/manage.cjs'));
    const all=[...new Set([...keys,...Object.keys(next.files)])];
    check(new Set(all.map(k=>k.toLowerCase())).size===all.length);
    const changed=[],retained=[];
    for(const k of all){
      check(managed(k)&&!k.split('/').some(part=>part.endsWith('.')));
      const dst=file(k);
      if(Object.hasOwn(next.files,k))check(hash(safe(stage,k))===next.files[k]);
      if(fs.existsSync(dst)&&hash(dst)!==old.files[k]){
        // Never run a backup. Existing tools can stay in place only on an identical upstream base.
        if(old.files[k]&&old.files[k]===next.files[k]&&/\.(cjs|py)$/.test(k)&&!['scripts/manage.cjs','scripts/local.cjs'].includes(k))retained.push(k);
        else changed.push(k);
      }
    }
    const backup='my/previous-'+old.version+'-'+crypto.randomUUID();
    const rules=file('my/rules.md'),review=[],imported=[];
    let extra='';
    for(const k of changed){
      const dst=file(backup+'/'+k+'.bak');
      fs.mkdirSync(path.dirname(dst),{recursive:true});
      fs.copyFileSync(file(k),dst,fs.constants.COPYFILE_EXCL);
      check(hash(dst)===hash(file(k)));
      const addition=['AGENTS.md','CLAUDE.md'].includes(k)?addedRules(fs.readFileSync(dst),old.files[k]):'';
      if(addition){
        imported.push(k);
        const existing=fs.existsSync(rules)?fs.readFileSync(rules,'utf8'):'';
        if(!('\n'+existing.replace(/\r\n/g,'\n')+extra+'\n').includes('\n'+addition+'\n'))extra+='\n\n'+addition+'\n';
      }else review.push(k);
    }
    const undo=new Map();
    try{
      if(extra){
        undo.set(rules,fs.existsSync(rules)?fs.readFileSync(rules):null);
        fs.appendFileSync(rules,extra);
      }
      for(const k of [...all,'distribution.json']){
        if(retained.includes(k))continue;
        const dst=file(k);
        if(k!=='distribution.json'&&fs.existsSync(dst))check(hash(dst)===(changed.includes(k)?hash(file(backup+'/'+k+'.bak')):old.files[k]));
        undo.set(dst,fs.existsSync(dst)?fs.readFileSync(dst):null);
        if(k!=='distribution.json'&&!Object.hasOwn(next.files,k)){fs.rmSync(dst,{force:true});continue;}
        fs.mkdirSync(path.dirname(dst),{recursive:true});
        fs.copyFileSync(safe(stage,k),dst);
      }
    }catch(e){for(const [dst,data] of undo)data?fs.writeFileSync(dst,data):fs.rmSync(dst,{force:true});throw e;}
    return changed.length||retained.length?{backup:changed.length?backup:null,imported,review,retained}:null;
  }
  const profile=priv('profile.json');
  if(fs.existsSync(profile)){
    const p=read(profile),owner=p.person?.name??p.profile?.name;
    check(typeof owner==='string'&&path.isAbsolute(local));
    const id=crypto.createHash('sha256').update(JSON.stringify([root,owner])).digest('hex').slice(0,24);
    const dir=safe(local,'gwork-helper/private/edge-'+id);
    fs.rmSync(dir,{recursive:true,force:true});
  }
  for(const dir of ['learning','forms','wxs-controls','action-permissions']){
    const folder=priv(dir);
    if(fs.existsSync(folder))for(const k of fs.readdirSync(folder))if(dir==='wxs-controls'?/^(?:Link|AutoSend)-[\w-]+\.txt$/.test(k):/^[\w.-]+\.json$/.test(k))fs.unlinkSync(priv(dir+'/'+k));
  }
  if(fs.existsSync(file('private')))for(const name of fs.readdirSync(file('private')))
    if(/^[0-9a-f]{32}\.dpapi$/i.test(name))fs.unlinkSync(priv(name));
  for(const k of ['update-notice.json','login-secret.dpapi','consent.json','edge-profile.json','navigation-history.json','runner.lock','headless-session-quarantine.json','profile.json'])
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
if(require.main===module){
  const [, ,op,stage,target]=process.argv;
  const here=path.resolve(__dirname,'..');
  if(target)check(op==='Update'&&path.resolve(stage)===here&&path.isAbsolute(target));
  const report=manage(target||here,op,stage);
  if(op==='Update'){
    const result=require('./local.cjs').inspect(target||here);
    console.log('개인 기능 정적 점검 · 스킬 '+result.skills.length+'개 · 확인 필요 '+result.issues.length+'건');
    for(const item of result.issues)console.log('개인 기능 검토 필요',item.file,item.reason);
  }
  if(report){
    if(report.backup)console.log('개인 수정 원본 보관 '+report.backup);
    if(report.retained.length)console.log('배포 원본 동일 · 기존 코드 유지 '+report.retained.join(', '));
    if(report.imported.length)console.log('my/rules.md 반영 '+report.imported.join(', '));
    if(report.review.length){
      console.log('검토 필요 · 자동 적용하지 않은 수정 '+report.review.join(', '));
      console.log('이전 공식본·백업·새 공식본을 대조해 개인 변경만 my/로 옮기고 검증하세요. 백업은 실행하지 마세요.');
    }
  }
}
