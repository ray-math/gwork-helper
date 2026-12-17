'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createReadStream}=require('node:fs');
const {randomUUID,createHash}=require('node:crypto');
const {inflateRawSync,crc32}=require('node:zlib');
const maxBytes=50*1024*1024;
function fail(safeCode){throw Object.assign(new Error(safeCode),{safeCode});}
function trusted(value,origin,blob=false){
  let url;
  try{url=new URL(value);}catch{fail('DOCUMENT_ORIGIN_INVALID');}
  if(!origin||url.origin!==origin||url.username||url.password||
      (url.protocol!=='https:'&&!(blob&&url.protocol==='blob:'&&origin.startsWith('https://'))))
    fail('DOCUMENT_ORIGIN_INVALID');
}
const packages={
  '.odt':['mimetype','content.xml','META-INF/manifest.xml'],
  '.hwpx':['Contents/content.hpf','Contents/section0.xml'],
  '.docx':['[Content_Types].xml','word/document.xml'],
  '.xlsx':['[Content_Types].xml','xl/workbook.xml'],
  '.pptx':['[Content_Types].xml','ppt/presentation.xml']
};
// Inspect ZIP headers, and verify ODT identity by reading bounded package members.
function odtPart(name,compressed,method,size,checksum){
  if(!size||size>12*1024*1024||![0,8].includes(method))return false;
  let part;
  try{part=method===0?compressed:inflateRawSync(compressed,{maxOutputLength:size});}
  catch{return false;}
  if(part.length!==size||(crc32&&crc32(part)!==checksum))return false;
  const mime='application/vnd.oasis.opendocument.text';
  if(name==='mimetype')return part.equals(Buffer.from(mime));
  if(name==='META-INF/manifest.xml')return part.includes(mime);
  return part.includes('document-content')&&part.includes('office:text');
}
function packageMatches(data,required){
  if(data.length<22||data.readUInt32LE(0)!==0x04034b50)return false;
  const end=data.lastIndexOf(Buffer.from('504b0506','hex'));
  if(end<0||end+22>data.length||end+22+data.readUInt16LE(end+20)!==data.length||
     data.readUInt32LE(end+4)!==0)return false;
  const count=data.readUInt16LE(end+10),start=data.readUInt32LE(end+16);
  if(start+data.readUInt32LE(end+12)!==end||data.readUInt16LE(end+8)!==count)return false;
  const needed=new Set(required);
  let at=start;
  for(let i=0;i<count;i++){
    if(at+46>end||data.readUInt32LE(at)!==0x02014b50)return false;
    const length=data.readUInt16LE(at+28),local=data.readUInt32LE(at+42);
    const next=at+46+length+data.readUInt16LE(at+30)+data.readUInt16LE(at+32);
    if(next>end||local+30>start||data.readUInt32LE(local)!==0x04034b50)return false;
    const name=data.subarray(at+46,at+46+length);
    if(data.readUInt16LE(local+26)!==length||!name.equals(data.subarray(local+30,local+30+length))||
       local+30+length+data.readUInt16LE(local+28)+data.readUInt32LE(at+20)>start)return false;
    const member=name.toString('utf8'),size=data.readUInt32LE(at+24);
    if(required===packages['.odt']){
      if(/^[/\\]|\\|(^|\/)\.\.(\/|$)/.test(member)||data.readUInt16LE(at+8)&1)return false;
      if(required.includes(member)){
        const pos=local+30+length+data.readUInt16LE(local+28),method=data.readUInt16LE(at+10);
        if(!needed.has(member)||data.readUInt16LE(local+8)!==method||
           !odtPart(member,data.subarray(pos,pos+data.readUInt32LE(at+20)),method,size,data.readUInt32LE(at+16)))return false;
      }
    }
    if(size>0)needed.delete(member);
    at=next;
  }
  return at===end&&!needed.size;
}
function matches(data,ext){
  if(ext==='.pdf'){
    const tail=data.subarray(-4096).toString('latin1');
    const offset=Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1]);
    return /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(data.subarray(0,10).toString('latin1'))&&
      Number.isSafeInteger(offset)&&offset>=9&&offset<data.length&&
      /^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(data.subarray(offset,offset+32).toString('latin1'));
  }
  if(ext==='.hwp'){
    return data.length>=1024&&data.length%512===0&&data.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1'&&
      data.includes(Buffer.from('FileHeader\0','utf16le'))&&data.includes(Buffer.from('HWP Document File\0'));
  }
  return packageMatches(data,packages[ext]);
}

async function saveDocument(page,target,{outputDir,origin,click,expectedName,beforeSave,bodyFormat}){
  const body=bodyFormat!==undefined;
  if(body&&!['odt','pdf'].includes(bodyFormat))fail('DOCUMENT_TYPE_UNSUPPORTED');
  if((body||expectedName!==undefined)&&typeof beforeSave!=='function')fail('DOCUMENT_TARGET_REQUIRED');
  if(!outputDir||!path.isAbsolute(outputDir)||/^[\\/]{2}/.test(outputDir))fail('ACTION_OUTPUT_REQUIRED');
  const directory=await fs.lstat(outputDir);
  if(!directory.isDirectory()||directory.isSymbolicLink())fail('ACTION_OUTPUT_REQUIRED');
  trusted(page.url(),origin);
  if(!target||typeof click!=='function')fail('DOCUMENT_TARGET_REQUIRED');
  const [download]=await Promise.all([page.waitForEvent('download',{timeout:15000}),click()]);
  try{
    trusted(page.url(),origin);
    trusted(download.url(),origin,true);
    const name=download.suggestedFilename().normalize('NFC'),ext=path.extname(name).toLowerCase();
    if(body&&ext!=='.'+bodyFormat)fail('DOCUMENT_FORMAT_MISMATCH');
    if(!['.pdf','.hwp'].includes(ext)&&!Object.hasOwn(packages,ext))fail('DOCUMENT_TYPE_UNSUPPORTED');
    if(/[/\\:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name)||name.startsWith('.'))fail('DOCUMENT_NAME_INVALID');
    const stem=name.slice(0,-ext.length).trim().slice(0,60);
    if(!stem)fail('DOCUMENT_NAME_INVALID');
    if(/^(con|aux|prn|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *\./i.test(name))fail('DOCUMENT_NAME_INVALID');
    if(expectedName!==undefined&&name!==expectedName.normalize('NFC'))fail('ATTACHMENT_NAME_MISMATCH');
    const stream=await download.createReadStream();
    const temp=path.join(outputDir,'.'+randomUUID()+'.part');
    const verifyDirectory=async()=>{
      const dir=await fs.lstat(outputDir);
      if(dir.isSymbolicLink()||dir.ino!==directory.ino||dir.dev!==directory.dev)fail('ACTION_OUTPUT_REQUIRED');
    };
    await verifyDirectory();
    const handle=await fs.open(temp,'wx',0o600);
    try{
      let bytes=0;
      const hash=createHash('sha256');
      try{
        for await(const chunk of stream){
          bytes+=chunk.length;
          if(bytes>maxBytes)fail('DOCUMENT_TOO_LARGE');
          hash.update(chunk);
          await handle.writeFile(chunk);
        }
      }finally{await handle.close();}
      // A single bounded read for the ZIP directory and existing format checks.
      const digest=hash.digest('hex');
      {
        const data=await fs.readFile(temp);
        if(data.length!==bytes||createHash('sha256').update(data).digest('hex')!==digest||!matches(data,ext))
          fail('DOCUMENT_FORMAT_INVALID');
      }
      const named=body||expectedName;
      if(named)await beforeSave();
      await verifyDirectory();
      const file=path.join(outputDir,named?name:'doc-'+stem+'-'+randomUUID().slice(0,8)+ext);
      let created=true;
      try{await fs.copyFile(temp,file,fs.constants.COPYFILE_EXCL);}
      catch(e){if(!named||e.code!=='EEXIST')throw e;created=false;}
      if(!named)return {file,bytes};
      const stat=await fs.lstat(file);
      const conflict=body?'DOCUMENT_CONFLICT':'ATTACHMENT_CONFLICT';
      if(!stat.isFile()||stat.size!==bytes)fail(conflict);
      const saved=createHash('sha256');
      for await(const chunk of createReadStream(file))saved.update(chunk);
      if(saved.digest('hex')!==digest)fail(conflict);
      return {file,bytes,verified:true,created};
    }finally{await fs.unlink(temp);}
  }finally{
    // Remove Playwright's temporary copy, even if the type check rejected it.
    await download.delete().catch(()=>{});
  }
}
module.exports={saveDocument};
