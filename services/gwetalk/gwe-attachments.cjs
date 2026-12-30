'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

// Never enumerate a user's Downloads. Probe only the exact name from a matched
// message, and do not traverse junctions, network paths or symbolic links.
function regularLocal(file){
  if(!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||(process.platform==='win32'&&!/^[A-Za-z]:[\\/]/.test(file)))return;
  try{
    const parts=path.resolve(file).split(path.sep);
    let cur=parts.shift()+path.sep,stat;
    for(const part of parts){
      cur=path.join(cur,part);
      stat=fs.lstatSync(cur);
      if(stat.isSymbolicLink())return;
    }
    if(stat?.isFile()&&stat.nlink===1&&path.basename(fs.realpathSync.native(file))===path.basename(file))return stat;
  }catch{/* A missing or inaccessible attachment is still useful metadata. */}
}

function downloadRoots(home=process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk'),downloads){
  const ini=path.join(home,'ucw_config.ini');
  let configured;
  try{
    if(regularLocal(ini)?.size<4*1024*1024){
      const raw=fs.readFileSync(ini);
      const text=raw[0]===255&&raw[1]===254?raw.toString('utf16le'):raw.toString('utf8');
      const line=/^downloaddir=(.*)$/im.exec(text)?.[1];
      configured=line?.includes('\uFFFD')?/^downloaddir=(.*)$/im.exec(new TextDecoder('euc-kr').decode(raw))?.[1]:line;
    }
  }catch{/* Use the standard folders below. */}
  // These are search locations. An old UCWare preference is never a save target.
  const roots=[downloads,process.env.GWE_TALK_DOWNLOAD_DIR,configured,path.join(home,'Down'),path.join(home,'dn_temporary'),
    path.join(os.homedir(),'Documents','Messenger Download')];
  const docs=path.join(os.homedir(),'Documents');
  roots.push(path.join(os.homedir(),'Downloads'),path.join(home,'temp'),path.join(docs,'메신저 다운로드'));
  if(configured&&['downloads','messenger download','메신저 다운로드'].includes(path.basename(configured).toLowerCase()))
    for(const name of ['Messenger Download','메신저 다운로드','Downloads'])roots.push(path.join(path.dirname(configured),name));
  const unique=new Map();
  for(const r of roots){
    if(!r||!path.isAbsolute(r)||/^[/\\]{2}/.test(r))continue;
    const dir=path.resolve(r),key=process.platform==='win32'?dir.toLowerCase():dir;
    if(!unique.has(key))unique.set(key,dir);
  }
  return [...unique.values()];
}

function localDirectory(dir){
  if(!dir||!path.isAbsolute(dir)||/^[/\\]{2}/.test(dir))return false;
  if(process.platform==='win32'&&!/^[a-z]:[/\\]/i.test(dir))return false;
  try{
    const resolved=path.resolve(dir);
    return fs.statSync(resolved).isDirectory()&&fs.realpathSync.native(resolved).toLowerCase()===resolved.toLowerCase();
  }catch{return false;}
}

// UCWare's "download all" can bypass the Save dialog. Only deliver a newly
// requested attachment after the local candidates agree, never overwrite.
function saveVerifiedAttachment({name,localPath,bytes,sha256},downloads){
  if(!localPath||!sha256||name!==path.basename(localPath)||!localDirectory(downloads))return false;
  const dest=path.join(downloads,name);
  if(verifyAttachment(localPath,bytes)!==sha256)return false;
  if(!fs.existsSync(dest)){
    try{fs.copyFileSync(localPath,dest,fs.constants.COPYFILE_EXCL);}
    catch{return false;}
  }
  return verifyAttachment(dest,bytes)===sha256;
}

function verifyAttachment(file,bytes){
  if(!file||bytes<=0||bytes>52428800||regularLocal(file)?.size!==bytes)return;
  const data=fs.readFileSync(file);
  if(data.length!==bytes||(/\.pdf$/i.test(file)&&(data.subarray(0,5).toString()!=='%PDF-'||!data.subarray(-4096).includes('%%EOF'))))return;
  return require('node:crypto').createHash('sha256').update(data).digest('hex');
}
function parseAttachments(raw,roots=downloadRoots(),verify=false){
  if(typeof raw!=='string'||!raw)return [];
  const fields=raw.split('|'),items=[];
  if(fields.at(-1)==='')fields.pop();
  if(fields.length%4)return [];
  for(let i=0;i+3<fields.length;i+=4){
    const name=fields[i+1],size=fields[i+2];
    if(!name||name.length>255||/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)||
      /^(?:con|nul|aux|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||!/^\d+(,\d{3})*$/.test(size))continue;
    const bytes=Number(size.replaceAll(',',''));
    if(!Number.isSafeInteger(bytes))continue;
    const matches=new Set();
    for(const root of roots){
      const file=path.join(root,name);
      if(regularLocal(file)?.size===bytes)matches.add(file);
    }
    const hits=[...matches];
    if(verify&&hits.length){
      const hashes=hits.map(file=>verifyAttachment(file,bytes));
      if(hashes[0]&&new Set(hashes).size===1)items.push({name,bytes,localPath:hits[0],sha256:hashes[0]});
      else items.push({name,bytes,invalid:true});
    }else items.push({name,bytes,...(hits.length===1?{localPath:hits[0]}:{})});
  }
  return items;
}
module.exports={parseAttachments,downloadRoots,localDirectory,saveVerifiedAttachment};
