'use strict';
// Local reference only. No messenger API, message writes, background worker or index.
const fs = require('node:fs');
const path = require('node:path');
const fail = code => { throw Object.assign(new Error(code), {safeCode:code}); };
const utcKey = ms => new Date(ms).toISOString().replace(/\D/g,'').slice(0,14);
function koreanTime(raw,seconds=false){
  const parts = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/.exec(raw);
  if(!parts)return null;
  const [,y,m,d,h,i,s]=parts;
  const time=Date.UTC(+y,m-1,+d,+h,+i,+s);
  if(!Number.isFinite(time)||utcKey(time)!==raw.slice(0,14))return null;
  return new Date(time+9*3600000).toISOString().slice(0,seconds?19:16).replace('T',' ');
}
const clean = text => String(text??'').replace(/[\x00-\x1f\s]+/g,' ').trim();
const redact = text => clean(text)
  .replace(/\b\d{6}[- ]?[1-8]\d{6}\b/g,'[식별번호]')
  .replace(/\b01[016789][- .]?\d{3,4}[- .]?\d{4}\b/g,'[연락처]')
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[이메일]')
  .replace(/https?:\/\/\S+/gi,'[링크]');
const {parseAttachments,downloadRoots}=require('./gwe-attachments.cjs');
function search({file,name,terms,days,offset=0,csv=false,recent=false,roots,sender,subject,hasAttachment,missing=false,direction,now=Date.now()}){
  if(typeof name!=='string'||!name.trim())fail('PROFILE_REQUIRED');
  const filtered=sender!==undefined||subject!==undefined||hasAttachment!==undefined||missing;
  if(direction===undefined)direction=filtered?'recv':'both';
  for(const value of [sender,subject]){
    if(value!==undefined&&(typeof value!=='string'||!clean(value)||value.length>200))fail('INVALID_SEARCH');
  }
  if((hasAttachment!==undefined&&typeof hasAttachment!=='boolean')||typeof missing!=='boolean'||
    (missing&&hasAttachment===false)||(filtered&&direction!=='recv'))fail('INVALID_SEARCH');
  if(!Array.isArray(terms)||(!csv&&!recent&&!terms.length&&!filtered)||(recent&&(csv||!days||days>7))||terms.length>5||terms.some(t=>typeof t!=='string'||!t.trim()||t.length>80)||
    !Number.isSafeInteger(offset)||offset<0||(days!==undefined&&(!Number.isInteger(days)||days<1||days>3650))||!['recv','send','both'].includes(direction))fail('INVALID_SEARCH');
  const words=terms.map(clean);
  if(words.some(word=>!word))fail('INVALID_SEARCH');
  if(!fs.existsSync(file))fail('GWE_DB_NOT_FOUND');
  if(!process.getBuiltinModule?.('node:sqlite'))fail('NODE_SQLITE_REQUIRED');
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=700; BEGIN');
    const owners=db.prepare("SELECT DISTINCT msg_owner_id FROM tbl_message WHERE msg_kind='send' AND msg_owner_id=msg_send_id AND msg_send_name=? LIMIT 2").all(name.trim());
    if(owners.length!==1||!owners[0].msg_owner_id)fail('GWE_OWNER_UNVERIFIED');
    const columns=db.prepare('pragma table_info(tbl_message)').all().map(c=>c.name);
    const files=columns.includes('msg_file_list');
    const receipt=filtered&&!csv&&columns.includes('msg_recv_date')?'msg_recv_date,':'';
    const filenames=files&&typeof db.function==='function';
    if(filenames)db.function('file_names',{deterministic:true},raw=>parseAttachments(raw,[]).map(f=>f.name).join('\n'));
    const cols="coalesce(msg_subject,'')||char(10)||coalesce(msg_srh_content,'')"+(filenames?"||char(10)||file_names(msg_file_list)":"");
    const conditions=[],params=[];
    if(sender!==undefined){conditions.push('msg_send_name=? COLLATE BINARY');params.push(sender.trim());}
    if(subject!==undefined){conditions.push('instr(lower(msg_subject),lower(?))>0');params.push(subject.trim());}
    if(hasAttachment!==undefined||missing){
      if(!files)fail('ATTACHMENT_METADATA_UNAVAILABLE');
      conditions.push(missing||hasAttachment?"coalesce(msg_file_list,'')<>''":"coalesce(msg_file_list,'')=''");
    }
    const condition=conditions.concat(words.map(()=>"(instr(lower("+cols+"),lower(?))>0)")).join(' AND ')||'1';
    const limit=recent?16:5;
    const query=db.prepare('SELECT '+receipt+'msg_send_name,msg_kind,msg_send_date,msg_subject,msg_srh_content,'+(files?'msg_file_list':'NULL AS msg_file_list')+' FROM tbl_message '+
      "WHERE msg_owner_id=? AND msg_kind IN ('recv','send') AND group_id=msg_kind "+
      "AND (?='both' OR msg_kind=?) AND msg_send_date>=? AND msg_send_date<? AND "+condition+
      ' ORDER BY msg_send_date DESC,rowid DESC');
    const dirs=roots??(csv&&!missing?[]:downloadRoots());
    const rows=[];
    // Apply local file checks before pagination, only for matching messages.
    for(const row of query.iterate(owners[0].msg_owner_id,direction,direction,
        days?utcKey(now-days*86400000):'',utcKey(now+1000),...params,...words)){
      if(missing){
        row.attachments=parseAttachments(row.msg_file_list,dirs);
        if(!row.attachments.some(a=>!a.localPath))continue;
      }
      if(offset>0){offset--;continue;}
      rows.push(row);
      if(!csv&&rows.length>limit)break;
    }
    return {more:!csv&&rows.length>limit,items:(csv?rows:rows.slice(0,limit)).map(row=>{
      const receivedAt=receipt&&koreanTime(row.msg_recv_date,true);
      const text=redact(row.msg_srh_content);
      const files=row.attachments??parseAttachments(row.msg_file_list,dirs);
      const hits=words.map(w=>text.toLowerCase().indexOf(w.toLowerCase())).filter(i=>i>=0);
      const start=hits.length?Math.max(0,Math.min(...hits)-45):0;
      return {date:koreanTime(row.msg_send_date),direction:row.msg_kind,subject:redact(row.msg_subject).slice(0,csv?32767:filtered?200:100),
        ...(filtered&&!csv?{sender:redact(row.msg_send_name)}:{}),
        ...(receivedAt?{receivedAt}:{}),
        ...(files.length?{attachments:files}:{}),
        excerpt:csv?text.slice(0,32767):(start?'…':'')+text.slice(start,start+180)+(text.length>start+180?'…':'')};
    })};
  }finally{db.close();}
}
function spreadsheet(items){
  function quote(value){
    const text=String(value??'').replace(/"/g,'""');
    return '"'+(/^\s*[=+@-]/.test(text)?"'":'')+text+'"';
  }
  const lines=[['일시(KST)','구분','제목','검색용 본문','첨부파일명'],...items.map(m=>[
    m.date,m.direction==='recv'?'받음':'보냄',m.subject,m.excerpt,m.attachments?.map(a=>a.name).join(' / ')])];
  return '\uFEFF'+lines.map(line=>line.map(quote).join(',')).join('\r\n');
}
function preview(item,term){
  if(!item?.localPath)fail('ATTACHMENT_NOT_LOCAL');
  const r=require('node:child_process').spawnSync('python',['-I','-B','-X','utf8',path.join(__dirname,'document-preview.py')],{
    input:JSON.stringify({file:item.localPath,term}),encoding:'utf8',windowsHide:true,timeout:8000,maxBuffer:65536});
  if(r.status!==0)fail('PREVIEW_UNAVAILABLE');
  const result=JSON.parse(r.stdout);
  if(!result.text)fail(result.error||'PREVIEW_UNAVAILABLE');
  return {name:item.name,text:redact(result.text),matched:result.matched};
}
function parseArgs(argv){
  const args={terms:[]};
  let selected;
  for(let i=0;i<argv.length;i++){
    const arg=argv[i];
    const field=/^--(sender|subject)(?:=(.*))?$/s.exec(arg);
    if(field){
      const value=field[2]??argv[++i];
      if(!value||value.startsWith('--')||args[field[1]]!==undefined)fail('INVALID_SEARCH');
      args[field[1]]=value;
    }else if(arg==='--missing')args.missing=true;
    else if(arg==='--has-attachment'||arg==='--no-attachment'){
      if(args.hasAttachment!==undefined)fail('INVALID_SEARCH');
      args.hasAttachment=arg==='--has-attachment';
    }else if(arg==='--recv'||arg==='--send')args.direction=arg.slice(2);
    else if(arg.startsWith('--days='))args.days=Number(arg.slice(7));
    else if(arg.startsWith('--offset='))args.offset=Number(arg.slice(9));
    else if(arg==='--csv')args.csv=true;
    else if(arg==='--recent')args.recent=true;
    else if(/^--preview=[1-5]:[1-9]\d*$/.test(arg))selected=arg.slice(10).split(':').map(Number);
    else if(arg.startsWith('--'))fail('INVALID_SEARCH');
    else args.terms.push(arg);
  }
  if(args.csv&&(selected||args.offset))fail('INVALID_SEARCH');
  if(args.recent){
    if(selected||args.csv||args.missing)fail('INVALID_SEARCH');
    args.days??=4;
    args.roots=[];
  }
  return {args,selected};
}
module.exports={search,spreadsheet,preview,parseArgs};
if(require.main===module){
  try{
    const profile=JSON.parse(fs.readFileSync(path.join(__dirname,'../private/profile.json'),'utf8').replace(/^\uFEFF/,''));
    const home=process.env.GWE_TALK_HOME||path.join(process.env.SystemDrive||'C:','/UCWARE/GWE Talk');
    if(!/^[a-z]:[\\/]/i.test(home))fail('LOCAL_INSTALL_REQUIRED');
    const name=profile.schemaVersion===2?profile.person?.name:profile.schemaVersion===1?profile.profile?.name:undefined;
    const {args,selected}=parseArgs(process.argv.slice(2));
    Object.assign(args,{file:path.join(home,'Data/message/msg_data.db'),name});
    const result=search(args);
    if(args.recent){
      console.log(JSON.stringify({days:args.days,more:result.more,items:result.items.map(m=>[m.date,m.direction,m.subject.slice(0,80),m.excerpt.slice(0,130),m.attachments?.length||0])}));
    }else if(args.csv){
      const dest=path.join(__dirname,'../private/gwe-'+require('node:crypto').randomUUID()+'.csv');
      fs.writeFileSync(dest,spreadsheet(result.items),{flag:'wx',mode:0o600});
      console.log(JSON.stringify({file:dest,count:result.items.length}));
    }else if(selected){
      const [i,j]=selected;
      console.log(JSON.stringify(preview(result.items[i-1]?.attachments?.[j-1],args.terms[0])));
    }else console.log(JSON.stringify(result));
  }catch(error){
    console.log(JSON.stringify({ok:false,code:error.safeCode||'GWE_REFERENCE_UNAVAILABLE'}));
    process.exitCode=1;
  }
}
