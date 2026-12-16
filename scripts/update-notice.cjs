'use strict';
const fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const {persist}=require('./navigation-history.cjs');
const root=path.resolve(__dirname,'..');
const repo='ray-math/gwork-helper';
const valid=v=>typeof v==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v);
function newer(v,current){
  if(!valid(v)||!valid(current))return false;
  const b=current.split('.').map(Number);
  for(const [i,n] of v.split('.').map(Number).entries())if(n!==b[i])return n>b[i];
  return false;
}
function day(){
  const d=new Date();
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].join('-');
}
function cache(dir){
  if(fs.existsSync(path.join(dir,'local','no-update-check')))return;
  const priv=path.join(dir,'private');
  if(!fs.existsSync(path.join(priv,'profile.json'))||fs.lstatSync(priv).isSymbolicLink())return;
  return path.join(priv,'update-notice.json');
}
function read(file){
  try{
    const st=fs.lstatSync(file);
    if(st.isFile()&&st.nlink===1&&st.size<1024)return JSON.parse(fs.readFileSync(file,'utf8'))||{};
  }catch{}
  return {};
}
// Serialize only local state transitions. Never hold the lock during a network request.
function change(file,fn){
  const lock=file+'.lock';
  try{
    if(Date.now()-fs.lstatSync(lock).mtimeMs>60000)fs.unlinkSync(lock);
  }catch{}
  const fd=fs.openSync(lock,'wx',0o600);
  try{return fn(read(file));}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
function start(dir=root,today=day(),launch=()=>{
  const child=spawn(process.execPath,[__filename],{windowsHide:true,detached:true,stdio:'ignore'});
  child.on('error',()=>{});
  child.unref();
}){
  try{
    const file=cache(dir);
    if(!file||read(file).day===today)return;
    change(file,state=>{
      if(state.day===today)return;
      persist(file,{day:today,notified:state.notified});
      launch();
    });
  }catch{}
}
async function refresh(dir=root,request=fetch){
  const file=cache(dir);
  if(!file)return;
  const stamp=read(file).day;
  const response=await request('https://api.github.com/repos/'+repo+'/releases/latest',{
    headers:{'User-Agent':'Gwork-Release-Check'},redirect:'error',signal:AbortSignal.timeout(4000)
  });
  if(!response.ok)return;
  const r=await response.json(),v=r.tag_name?.slice(1);
  if(!valid(v)||r.tag_name!=='v'+v||r.draft!==false||r.prerelease!==false||
    !r.assets?.some(a=>a.name==='gwork-helper.zip'&&a.browser_download_url==='https://github.com/'+repo+'/releases/download/v'+v+'/gwork-helper.zip'))return;
  change(file,state=>{
    if(stamp&&state.day===stamp&&cache(dir))persist(file,{...state,latest:v});
  });
}
function take(dir=root){
  try{
    const file=cache(dir);
    if(!file)return;
    const current=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')).version;
    const eligible=s=>newer(s.latest,current)&&(!valid(s.notified)||newer(s.latest,s.notified));
    if(!eligible(read(file)))return;
    return change(file,state=>{
      if(!eligible(state))return;
      persist(file,{...state,notified:state.latest});
      return 'v'+state.latest;
    });
  }catch{}
}
module.exports={start,take,refresh};
if(require.main===module)refresh().catch(()=>{});
