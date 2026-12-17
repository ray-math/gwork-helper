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

function downloadRoots(home=process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk')){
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
  const roots=[process.env.GWE_TALK_DOWNLOAD_DIR,configured,path.join(home,'Down'),path.join(home,'dn_temporary'),
    path.join(os.homedir(),'Documents','Messenger Download')];
  if(configured&&path.basename(configured).toLowerCase()==='downloads')
    roots.push(path.join(path.dirname(configured),'Messenger Download'));
  if(configured&&path.basename(configured).toLowerCase()==='messenger download')
    roots.push(path.join(path.dirname(configured),'Downloads'));
  return [...new Set(roots.filter(r=>r&&path.isAbsolute(r)&&!/^[/\\]{2}/.test(r)).map(r=>path.normalize(r)))];
}

function parseAttachments(raw,roots=downloadRoots()){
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
    items.push({name,bytes,...(matches.size===1?{localPath:[...matches][0]}:{})});
  }
  return items;
}
module.exports={parseAttachments,downloadRoots};
