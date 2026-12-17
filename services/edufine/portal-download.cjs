'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createReadStream}=require('node:fs');
const {randomUUID,createHash}=require('node:crypto');
const {matches,packages}=require('../../core/file-formats.cjs');
const maxBytes=50*1024*1024;
function fail(safeCode){throw Object.assign(new Error(safeCode),{safeCode});}
function trusted(value,origin,blob=false){
  let url;
  try{url=new URL(value);}catch{fail('DOCUMENT_ORIGIN_INVALID');}
  if(!origin||url.origin!==origin||url.username||url.password||
      (url.protocol!=='https:'&&!(blob&&url.protocol==='blob:'&&origin.startsWith('https://'))))
    fail('DOCUMENT_ORIGIN_INVALID');
}
async function saveDocument(page,target,{outputDir,origin,expectedName,beforeSave,bodyFormat}){
  const body=bodyFormat!==undefined;
  if(body&&!['odt','pdf'].includes(bodyFormat))fail('DOCUMENT_TYPE_UNSUPPORTED');
  if((body||expectedName!==undefined)&&typeof beforeSave!=='function')fail('DOCUMENT_TARGET_REQUIRED');
  if(!outputDir||!path.isAbsolute(outputDir)||/^[\\/]{2}/.test(outputDir))fail('ACTION_OUTPUT_REQUIRED');
  const directory=await fs.lstat(outputDir);
  if(!directory.isDirectory()||directory.isSymbolicLink())fail('ACTION_OUTPUT_REQUIRED');
  trusted(page.url(),origin);
  if(!target)fail('DOCUMENT_TARGET_REQUIRED');
  const download=await require('../../core/native-downloads.cjs').capture(page,{target,origin,check:beforeSave,expectedName});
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
    // Release the response even when validation rejected it.
    await download.delete().catch(()=>{});
  }
}
module.exports={saveDocument};
