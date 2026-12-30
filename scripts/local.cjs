'use strict';
// Discover instructions without loading a user's program. Never index backups or secrets.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const key=s=>s.normalize('NFC').toLowerCase().replace(/\s+/g,'');
const skillPath=/^my\/(?!(?:rules|README)\.md$)(?:[^/]+\.md|[^/]+\/SKILL\.md|skills\/(?:[^/]+\.md|[^/]+\/SKILL\.md)|루틴\/\d{4}\/[^/]+\.md)$/i;
const requestWords=/^(?:우리|관련|올해|이번|미리|확인|점검|작성|해주세요|부탁해(?:요)?|(?:만들어|찾아|알려|확인해|점검해|작성해|해)(?:줘|주세요|둬)?|주세요|\d+(?:년|년도|월|일|학년도|학기)?)$/u;
function matchWords(title,words){
  const searchable=key(title);
  const matches=words.filter(word=>{
    if(searchable.includes(word))return true;
    const stem=word.replace(/(?:이랑|에서|으로|하고|랑|는|은|을|를|과|와)$/u,'');
    return stem.length>=2&&stem!==word&&searchable.includes(stem);
  });
  if(matches.length>=2||words.length===1)return matches.length;
  // A subject before a document name is context, so do not return subject-only matches.
  const task=words.at(-1);
  return task.length>=4&&matches.includes(task)?1:0;
}
function schoolYear(date=new Date()){
  const [year,month]=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).format(date).split('-').map(Number);
  return year-(month<3?1:0);
}
function inspect(base=root,topic=null,year=schoolYear()){
  const issues=[],skills=[],files=new Map();
  const exact=topic?key(topic):'';
  const tokens=topic?.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
  const words=[...new Set(tokens.filter(word=>word.length>=2&&!requestWords.test(word)))];
  const related=[];
  function heading(file){
    const fd=fs.openSync(file,'r'),buf=Buffer.alloc(2048);
    try{return buf.toString('utf8',0,fs.readSync(fd,buf,0,buf.length,0));}
    finally{fs.closeSync(fd);}
  }
  const note=(file,reason)=>issues.push({file,reason});
  function scan(folder,depth=0){
    const abs=path.join(base,folder),st=fs.lstatSync(abs,{throwIfNoEntry:false});
    if(!st)return;
    if(st.isSymbolicLink()||!st.isDirectory()||depth>6)return note(folder,'SKIPPED');
    for(const item of fs.readdirSync(abs,{withFileTypes:true})){
      const n=item.name,k=folder+'/'+n;
      if(/^(\.|previous-|node_modules$|__pycache__$)|\.(bak|dpapi)$/i.test(n))continue;
      if(!depth&&item.isFile()&&n==='rules.md'&&topic!==null)continue;
      if(folder==='my/루틴'&&n!==String(year))continue;
      if(item.isSymbolicLink()){note(k,'LINK_SKIPPED');continue;}
      if(item.isDirectory()){
        if(topic!==null&&depth>=2)continue;
        if(topic!==null&&['tools','preferences'].includes(n))continue;
        scan(k,depth+1);
        continue;
      }
      if(!item.isFile()||!/\.(md|cjs|mjs|js|py|ps1|json)$/i.test(n))continue;
      if(topic!==null&&!skillPath.test(k))continue;
      const file=path.join(base,k),stat=fs.lstatSync(file);
      if(stat.nlink!==1||stat.size>1024*1024){note(k,'SKIPPED');continue;}
      files.set(k,file);
    }
  }
  try{scan('my');}catch{note('my','UNREADABLE');}
  for(const [k,file] of files){
    const skill=skillPath.test(k);
    try{
      const text=(topic===null?fs.readFileSync(file,'utf8'):heading(file)).replace(/^\uFEFF/,'');
      if(skill){
        const title=(text.match(/^#\s+([^\r\n]+)/m)?.[1]||(k.endsWith('/SKILL.md')?path.posix.basename(path.posix.dirname(k)):path.basename(k,'.md'))).trim().slice(0,120);
        const entry={file:k,title};
        if(!exact||key(k+' '+title).includes(exact))skills.push(entry);
        else if(words.length){
          const score=matchWords(title,words);
          if(score)related.push({entry,score});
        }
        if(!text.trim())note(k,'EMPTY_SKILL');
      }
      if(topic!==null)continue;
      if(/(?:^|[\s('"\x60])(?:\.\/)?local[\\/][^\s]+/im.test(text.replace(/Local\\Gwork[\w.-]+/g,'')))note(k,'REVIEW local/ -> my/');
      if(skill||k==='my/rules.md'){
        if(skill&&k.endsWith('/SKILL.md')){
          for(const [,ref] of text.matchAll(/\x60\.\/([^/\x60\\\r\n]+\.(?:c?js|mjs|ps1|py|md|json))\x60/gim))
            if(!files.has(path.posix.join(path.posix.dirname(k),ref)))note(k,'MISSING ./'+ref);
        }
        for(const [,ref] of text.matchAll(/(?:^|[\s(\x60])(?:\.\/)?(my\/[^\s)\x60]+\.(?:c?js|mjs|ps1|py|md|json))(?=$|[\s)\x60])/gim))
          if(!files.has(ref))note(k,'MISSING '+ref);
      }else if(k.endsWith('.json'))JSON.parse(text);
      else if(/\.[cm]?js$/i.test(k)){
        if(k.endsWith('.cjs'))require('node:vm').compileFunction(text.replace(/^#![^\n]*/,''),['exports','require','module','__filename','__dirname']);
        else if(spawnSync(process.execPath,['--check',file],{windowsHide:true,timeout:5000}).status!==0)note(k,'SYNTAX');
        for(const [,ref] of text.matchAll(/(?:require\(\s*|from\s+|import\s*)['"](\.\.?\/[^'"\r\n]+)['"]/g)){
          try{require.resolve(path.resolve(path.dirname(file),ref));}catch{note(k,'MISSING '+ref);}
        }
      }else if(k.endsWith('.py')||k.endsWith('.ps1')){
        const py=k.endsWith('.py');
        const result=spawnSync(py?'python':'powershell.exe',py?
          ['-I','-B','-c','import ast,sys;ast.parse(sys.stdin.buffer.read().decode("utf-8"))']:
          ['-NoProfile','-NonInteractive','-Command','[Console]::InputEncoding=[Text.Encoding]::UTF8;$e=$null;$null=[System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$null,[ref]$e);if($e){exit 1}'],
          {input:text,timeout:6000,windowsHide:true});
        if(result.status!==0)note(k,result.error?'CHECK_UNAVAILABLE':'SYNTAX');
      }
    }catch{note(k,'INVALID_OR_UNREADABLE');}
  }
  if(!skills.length&&related.length){
    const best=Math.max(...related.map(match=>match.score));
    skills.push(...related.filter(match=>match.score===best).map(match=>match.entry));
  }
  return {ok:!issues.length,skills,issues};
}
module.exports={inspect,schoolYear};
if(require.main===module){
  const [op,...args]=process.argv.slice(2);
  if(op==='hint'){
    const hint=require('./common-hints.cjs').commonHints(args.join(' '));
    console.log(JSON.stringify({api:1,hint:hint??null}));
  }else if(op==='find'||op==='check'){
    const result=inspect(root,op==='find'?args.join(' '):null);
    console.log(JSON.stringify(result));
    if(!result.ok)process.exitCode=1;
  }else process.exitCode=2;
}
