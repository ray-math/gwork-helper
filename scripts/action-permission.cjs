'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const privateDir=path.resolve(__dirname,'../private');
const dir=path.join(privateDir,'action-permissions');
function fail(safeCode){throw Object.assign(new Error(safeCode),{safeCode});}
function account(){
 const profile=path.join(privateDir,'profile.json');
 if(!fs.existsSync(profile))fail('ACTION_PROFILE_REQUIRED');
 const p=JSON.parse(fs.readFileSync(profile,'utf8').replace(/^\uFEFF/,''));
 const owner=p.person?.name||p.profile?.name, id=p.certificate?.id||p.installationId;
 if(!owner||!id)fail('ACTION_PROFILE_REQUIRED');
 return digest([privateDir,owner,id]);
}
function eligible(step){
 const s=step?.name?.normalize?.('NFKC').replace(/[\s\u200b-\u200f\ufeff]/g,'');
 return step?.op==='click'&&['button','link'].includes(step.role)&&!!s&&
  !/암호|인증|비밀번호|로그인|로그아웃|결재|상신|승인|반려|발송|전송|제출|전결|취소|권한|공유|공개|업로드|삭제|초기화|전체마감|일괄마감|최종마감|마감해제|확인|submit|approve|send|password|login/i.test(s)&&
  /(?:적용|등록|변경|마감|산출|계산|집계|반영|처리|실행)(?:하기)?$/.test(s);
}
function signature(step){
 const {role,name,within,row=[]}=step;
 const valid=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=180&&!/[\x00-\x1f*]|:\/\//.test(x);
 if(!eligible(step)||!valid(name)||!valid(within?.name)||
    !(within.role==='tabpanel'&&/^선택됨, .+/.test(within.name)||within.role==='dialog'&&within.name.length>=3)||
    !Array.isArray(row)||row.length>8||!row.every(valid))fail('ACTION_PERMISSION_SCOPE_REQUIRED');
 return {within:{role:within.role,name:within.name},role,name,row};
}
function fileFor(spec){return path.join(dir,digest([account(),spec])+'.json');}
function inspect(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return;
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)fail('ACTION_PERMISSION_INVALID');
 const p=JSON.parse(fs.readFileSync(file,'utf8'));
 if(p.mode==='always'||(p.mode==='once'&&p.expires>Date.now()))return p;
}
function requireGrant(step,consume=false){
 const spec=signature(step),file=fileFor(spec),p=inspect(file);
 if(!p||digest(p.spec)!==digest(spec))fail('ACTION_PERMISSION_REQUIRED');
 if(consume&&p.mode==='once'){
  try{fs.unlinkSync(file);}catch{fail('ACTION_PERMISSION_REQUIRED');}
 }
}
function command(mode,step){
 if(mode==='list')return fs.existsSync(dir)?fs.readdirSync(dir).filter(x=>/^[a-f0-9]{64}\.json$/.test(x))
  .map(x=>path.join(dir,x)).flatMap(file=>{const p=inspect(file);return p&&fileFor(p.spec)===file?[p]:[];}):[];
 if(!['once','always','revoke'].includes(mode))fail('ACTION_PERMISSION_MODE');
 if(!step||Object.keys(step).some(k=>!['op','role','name','within','row'].includes(k))||
    Object.keys(step.within||{}).some(k=>!['role','name'].includes(k)))fail('ACTION_PERMISSION_INVALID');
 const spec=signature(step),file=fileFor(spec);
 if(mode==='revoke'){fs.rmSync(file,{force:true});return {revoked:true};}
 const p={mode,spec,...(mode==='once'?{expires:Date.now()+10*60*1000}:{})};
 fs.mkdirSync(dir,{recursive:true});
 const tmp=file+'.'+crypto.randomUUID();
 try{fs.writeFileSync(tmp,JSON.stringify(p),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}
 finally{fs.rmSync(tmp,{force:true});}
 return p;
}
if(require.main===module){
 try{const mode=process.argv[2];console.log(JSON.stringify(command(mode,mode==='list'?null:JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')))));}
 catch(e){console.log(JSON.stringify({ok:false,code:e.safeCode||'ACTION_PERMISSION_INVALID'}));process.exitCode=1;}
}
module.exports={eligible,requireGrant,command};
