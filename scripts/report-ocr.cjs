'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
function unavailable(){return Object.assign(new Error('REPORT_OCR_UNAVAILABLE'),{safeCode:'REPORT_OCR_UNAVAILABLE'});}
async function recognize(pngBase64){
  if(process.platform!=='win32'||typeof pngBase64!=='string'||pngBase64.length>16777216||
    !pngBase64.startsWith('iVBORw0KGgo')||!/^[A-Za-z0-9+/]+=*$/.test(pngBase64))throw unavailable();
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
      '-File',path.join(__dirname,'report-ocr.ps1')],{windowsHide:true,timeout:10000,maxBuffer:65536,encoding:'utf8'},
      (error,stdout)=>error?reject(unavailable()):resolve(stdout.trim()));
    child.stdin.on('error',()=>reject(unavailable()));
    child.stdin.end(pngBase64,'ascii');
  });
}
module.exports={recognize};
