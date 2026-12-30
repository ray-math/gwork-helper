'use strict';
const {projectRows}=require('../../core/table.cjs');
const {installTakeover,withTarget}=require('../../core/takeover.cjs');
const {withStableTarget}=require('../../core/stable-target.cjs');
const bodyPath=require.resolve('../../scripts/wxs-body.cjs');
if(!require(bodyPath).withViewer)delete require.cache[bodyPath];
const editor=require(bodyPath);
const account=require('./account.cjs');

const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const valid=t=>typeof t==='string'&&t.trim()===t&&t.length>0&&t.length<=200&&!/[\x00-\x1f]/.test(t);
function validate(input){
  if(input?.op==='account'){
    if(!account.valid(input.expectedName)||Object.keys(input).some(k=>!['op','expectedName','page'].includes(k))||
       input.page!==undefined&&(!Number.isSafeInteger(input.page)||input.page<0))fail('PORTAL_INPUT_INVALID');
    return input;
  }
  if(input&&Object.hasOwn(input,'expectedName')){
    const {expectedName,...action}=input;
    if(!account.valid(expectedName)||['controlStatus','pause','resume'].includes(action.op))fail('PORTAL_INPUT_INVALID');
    validateAction(action);
    return input;
  }
  return validateAction(input);
}
function validateAction(input){
  if(['progressDocument','recallDocument','confirmRecall','rewriteDocument'].includes(input?.op)){
    if(!valid(input.row)||!valid(input.author)||!/^\d{4}-\d\d-\d\d$/.test(input.date)||
       !Number.isSafeInteger(input.frame)||input.frame<0||
       input.page!==undefined&&(!Number.isSafeInteger(input.page)||input.page<0)||
       (input.op==='confirmRecall'?!valid(input.reason):input.reason!==undefined)||
       Object.keys(input).some(k=>!['op','frame','page','row','author','date','reason'].includes(k)))fail('PORTAL_INPUT_INVALID');
    return input;
  }
  if(input?.op==='lookup'){
    if(!valid(input.name)||input.name.length>55||Object.keys(input).some(k=>!['op','name','value'].includes(k))||
        input.value!==undefined&&!valid(input.value))fail('PORTAL_INPUT_INVALID');
    return input;
  }
  if(['sources','readFiles'].includes(input?.op))return require('./reader.cjs').validate(input);
  if(['brief','bulk','delta'].includes(input?.op)){
    if(!require('./bulk.cjs').validate(input))fail('PORTAL_INPUT_INVALID');
    return input;
  }
  if(input?.op==='menus'||input?.op==='budget'){
    if(!Object.keys(input).every(k=>['op','frame','page','contains'].includes(k))||
      [input.page,input.frame].some(i=>i!==undefined&&(!Number.isSafeInteger(i)||i<0))||
      input.contains!==undefined&&(!Array.isArray(input.contains)||!input.contains.length||input.contains.length>8||!input.contains.every(valid)))
      fail('PORTAL_INPUT_INVALID');
    return input;
  }
  if(input?.preview!==undefined||input?.attachments!==undefined){
    if(input.op!=='referenceDocument'||input.preview!==undefined&&(!valid(input.preview)||input.preview.length>100)||
      input.attachments!==undefined&&(!Array.isArray(input.attachments)||input.attachments.length>8||!input.attachments.every(valid)))
      fail('PORTAL_INPUT_INVALID');
  }
  if(!input||!['inspect','controlStatus','resume','pause','open','search','findDocuments','rows','download','desktopBody','desktopDocument','referenceDocument'].includes(input.op)||
    Object.keys(input).some(k=>!['op','name','contains','page','frame','row','value','offset','format','year','columns','expect','group','preview','attachments'].includes(k)))fail('PORTAL_INPUT_INVALID');
  for(const k of ['name','row','value'])if(input[k]!==undefined&&!valid(input[k]))fail('PORTAL_INPUT_INVALID');
  if(input.format!==undefined&&(!['desktopBody','desktopDocument','referenceDocument'].includes(input.op)||!['odt','pdf'].includes(input.format)))fail('PORTAL_INPUT_INVALID');
  if(input.year!==undefined&&(input.op!=='findDocuments'||!Number.isInteger(input.year)||input.year<1900||input.year>2100))fail('PORTAL_INPUT_INVALID');
  if(input.op==='findDocuments'&&(!input.value||input.name||input.row))fail('PORTAL_INPUT_INVALID');
  const {contains,columns,group,expect,offset}=input;
  if(Array.isArray(contains)){
    if(!['inspect','rows','findDocuments'].includes(input.op)||!contains.length||contains.length>8||!contains.every(valid))fail('PORTAL_INPUT_INVALID');
  }else if(contains!==undefined&&!valid(contains))fail('PORTAL_INPUT_INVALID');
  if(columns!==undefined&&(!['rows','findDocuments'].includes(input.op)||!Array.isArray(columns)||!columns.length||columns.length>8||
    new Set(columns).size!==columns.length||!columns.every(c=>valid(c)&&!/비밀번호|암호|인증서|인증번호|인증코드|password|passcode/i.test(c.replace(/\s/g,'')))))fail('PORTAL_INPUT_INVALID');
  if(group!==undefined&&(!columns||group!==true||offset!==undefined))fail('PORTAL_INPUT_INVALID');
  if(expect!==undefined&&(!columns||group||offset!==undefined||!expect||Object.getPrototypeOf(expect)!==Object.prototype||
    !Object.keys(expect).length||!Object.entries(expect).every(([k,v])=>columns.includes(k)&&valid(v))))fail('PORTAL_INPUT_INVALID');
  if(input.offset!==undefined&&input.op!=='rows')fail('PORTAL_INPUT_INVALID');
  for(const k of ['page','frame','offset'])if(input[k]!==undefined&&(!Number.isSafeInteger(input[k])||input[k]<0))fail('PORTAL_INPUT_INVALID');
  if(['open','search','download'].includes(input.op)&&!input.name)fail('PORTAL_TARGET_REQUIRED');
  if(['desktopBody','desktopDocument','referenceDocument'].includes(input.op)&&(!input.row||input.name))fail('PORTAL_TARGET_REQUIRED');
  if(input.op==='search'&&!input.value)fail('PORTAL_INPUT_INVALID');
  return input;
}
const {allowed,unique,openService,origins}=require('../portal/session.cjs');
async function run(session,command,raw,{outputDir,control,disconnected=()=>false,pinned}){
  const hold=raw?.hold===true;
  if(hold){raw={...raw};delete raw.hold;}
  const {expectedName,...input}=validate(raw),origin=origins[command];
  if(expectedName&&command!=='edufine'||input.op==='account'&&hold)fail('PORTAL_INPUT_INVALID');
  const targets=session.context.pages().filter(p=>allowed(p,origin));
  if((expectedName||['budget','brief','bulk','delta','sources','readFiles'].includes(input.op))&&
     (command!=='edufine'||!targets.length))fail('EDUFINE_NOT_OPEN');
  // Account checks use an already-open shell and never initiate SSO.
  if(expectedName&&input.page===undefined&&targets.length!==1)fail('PORTAL_PAGE_REQUIRED');
  const page=expectedName?targets[input.page??0]:await openService(session,command,input.page);
  if(!page)fail('PORTAL_UNAVAILABLE');
  if(pinned&&pinned!==page)fail('PORTAL_PAGE_CHANGED');
  const guard=await installTakeover(page);
  if(input.op==='controlStatus')return {ok:true,
    device:command==='edufine'?await page.evaluate(()=>Promise.all(['loopback-network','local-network'].map(async name=>{
      try{return (await navigator.permissions.query({name})).state;}catch{return 'unknown';}
    }))).then(([thisPC,network])=>({thisPC,network})):undefined,
    state:await guard.state(),reason:await guard.reason?.(),path:new URL(page.url()).pathname,badges:await page.locator('[data-neis-control]').evaluateAll(ns=>ns.map(n=>[n.shadowRoot?.querySelector('.dock')?.hidden,n.shadowRoot?.querySelector('.dock')?.dataset.owner]))};
  if(input.op==='pause'||input.op==='resume')return {ok:true,state:await guard[input.op]()};
  await guard.begin();
  let keep=false;
  try{
    if(hold)await guard.startTask();
    const checkPage=async()=>{
      if(disconnected()||!allowed(page,origin))fail('PORTAL_UNAVAILABLE');
      const status=control&&await control.state();
      if(control&&status!=='idle')fail(status==='busy'?'SESSION_BUSY':'MANUAL_CONTROL');
      await guard.beforeStep();
    };
    if(expectedName){
      await checkPage();
      if(input.op==='account'){
        const result=await account.inspect(page,origin,expectedName);
        await checkPage();
        return {ok:true,account:result};
      }
      await account.verify(page,origin,expectedName);
    }
    let notice;
    if(expectedName&&['inspect','rows','menus','brief','delta','bulk','lookup','findDocuments'].includes(input.op)){
      notice=await require('../../core/read-notice.cjs').clearReadNotice(page,async()=>{
        await checkPage();
        await account.verify(page,origin,expectedName);
      },'edufine');
      if(notice==='noRows')fail('QUERY_EMPTY_NOTICE');
    }
    const frames=page.frames().filter(f=>allowed(f,origin));
    let frame=frames[input.frame??0];
    if(input.op==='findDocuments'&&input.frame===undefined){
      const candidates=frames.filter(f=>new URL(f.url()).pathname.endsWith('/retrieveDocRegistRegstrList.do'));
      const active=await Promise.all(candidates.map(f=>activeFrame(page,f)));
      frame=active.filter(Boolean).length===1?candidates[active.indexOf(true)]:undefined;
    }
    if(!frame)fail('PORTAL_FRAME_REQUIRED');
    const check=async()=>{
      await checkPage();
      if(!allowed(frame,origin))fail('PORTAL_UNAVAILABLE');
      if(expectedName)await account.verify(page,origin,expectedName);
    };
    await check();

    if(command==='portal'&&input.op!=='inspect')await require('../portal/session.cjs').checkPortalLogin(page);
    if(await frame.locator('input[type=password]:visible').count())fail('SESSION_EXPIRED');
    const args={page,frame,origin,input,outputDir,check};
    const result=input.op==='lookup'?await require('../portal/lookup.cjs').run({...args,frames,activeFrame,perform}):
      ['sources','readFiles'].includes(input.op)?await require('./reader.cjs').run({...args,activeFrame}):
      ['bulk','brief','delta'].includes(input.op)?await require('./bulk.cjs').run(args):
      input.op==='menus'?await require('../portal/menus.cjs').run(args):
      input.op==='budget'?await require('./budget.cjs').run(args):await perform(args);
    await check();
    if(pinned&&(!allowed(page,origin)||session.context.pages().filter(p=>allowed(p,origin))[input.page]!==page))
      fail('PORTAL_PAGE_CHANGED');
    keep=hold;
    return {ok:true,frames:frames.length,...result,...(notice?{notices:[notice]}:{})};
  }finally{await guard.end();if(!keep)await guard.finishTask();}
}
async function activeFrame(page,frame){
  if(frame===page.mainFrame())return true;
  const el=await frame.frameElement();
  try{return await el.evaluate(n=>{
    const r=n.getBoundingClientRect();
    return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===n;
  });}finally{await el.dispose();}
}
// A department may give a navigation folder and a final action the same label.
// Require evidence of a disclosure, never a command in a form, document or dialog.
function folderInfo(n){
  const target=n.closest('a,button,[role=button],[role=treeitem],[role=menuitem]')||n;
  const tree=target.closest('[role=treeitem],li')||target;
  const list=tree.querySelector(':scope > ul,:scope > [role=group],:scope > [role=menu]');
  const aria=target.getAttribute('aria-expanded')??tree.getAttribute('aria-expanded');
  const blocked=!!target.closest('form,table,[role=dialog],[role=row],[contenteditable=true],[aria-disabled=true],[disabled]')||
    !!target.closest('a[href]')&&!/^(#|javascript:void\(0\);?)?$/i.test(target.closest('a[href]').getAttribute('href'));
  const expandable=!blocked&&(['true','false'].includes(aria)||!!list?.childElementCount);
  const expanded=aria!==null?aria==='true':!!list?.getClientRects().length;
  const branch=n.closest('.StaticControl.treeitemtext')?.parentElement;
  const icon=branch?.matches('.CellTreeItemControl.celltreeitem > .nexasimplecontainer')&&branch.querySelector(':scope > .TreeItemIconControl.treeitembutton');
  if(icon){
    const glyph=icon.querySelector(':scope > .nexacontentsbox');
    const marker=glyph&&getComputedStyle(glyph).backgroundImage.match(/\/btn_GRD_Tree(\w+)\.(?:png|gif|svg)/)?.[1];
    const confirmed=branch.parentElement.getAttribute('aria-label')?.trim()===n.innerText.trim()&&icon.getClientRects().length;
    const hidden=getComputedStyle(icon).visibility==='hidden';
    const name=n.innerText.trim();
    const treeLabel=hidden&&window===window.top&&location.origin==='https://klef.gwe.go.kr'&&location.pathname.endsWith('/main.do')&&
      n.matches('div.nexacontentsbox')&&target===n&&branch.parentElement.parentElement.matches('.GridCellControl.cell')&&
      !n.closest('a,button,[role=button],input,textarea')&&['기안','결재'].includes(name);
    const child=name==='기안'?/^(공용서식|샘플서식|임시저장|임시저장함|임시저장문서|자동저장문서|기안문서)$/:
      /^(결재(대기|진행|완료|현황|요청|예정)(함|문서)?|문서진행|반려함|반려문서)$/;
    const children=treeLabel?[...document.querySelectorAll('.StaticControl.treeitemtext')].filter(el=>el.checkVisibility()&&el.getClientRects().length&&getComputedStyle(el).visibility==='visible')
      .map(el=>el.innerText.replace(/\s/g,'')).filter(v=>child.test(v)):[];
    return {nexa:true,marker,treeLabel,children,expandable:!blocked&&!!confirmed&&(!hidden||treeLabel)&&['Expand','Collapse'].includes(marker),
      expanded:treeLabel?children.length>0:marker==='Collapse'};
  }
  return {expandable,expanded};
}
async function perform({page,frame,origin,input,outputDir,check}){
  const {op,name,contains,row}=input;
  if(['progressDocument','recallDocument','confirmRecall','rewriteDocument'].includes(op)){
    if(origin!==origins.edufine||!new URL(frame.url()).pathname.endsWith('/retrieveSanctnProgrsDocList.do')||
       !await activeFrame(page,frame))fail('DOCUMENT_TAB_INACTIVE');
    return require('./progress-document.cjs').run({page,frame,input,check});
  }
  if(new URL(page.url()).pathname==='/html/install.html'&&op!=='inspect'&&!(op==='open'&&name==='메인페이지로 이동'))fail('PORTAL_ENTRY_PENDING');
  if(op==='open'&&origin===origins.edufine&&/^표준서식\(결재\d+인,협조\d+인\)$/.test(name)&&!row){
    if(!new URL(frame.url()).pathname.endsWith('/retrieveCmmnFormatList.do')||!await activeFrame(page,frame))fail('DOCUMENT_TAB_INACTIVE');
    const link=await unique(frame.locator('td a').and(frame.getByText(name,{exact:true})));
    if(await link.getAttribute('title')!==name+' 새창열기')fail('PORTAL_TARGET_INVALID');
    await check();
    let opened;
    const {reused}=await editor.openOnce(name,async()=>{
      opened=page.waitForEvent('popup',{timeout:4500}).catch(()=>null);
      await withStableTarget(page,link,{timeout:3200},node=>node.click({timeout:3200}));
    },check,true);
    if(reused)return {opened:true,editor:'WXSClient',reused:true,saved:false};
    const popup=await opened;
    if(popup)await popup.waitForLoadState('domcontentloaded',{timeout:5000}).catch(()=>{});
    if(!popup||!allowed(popup,origin)){
      await check();
      if((await editor.viewer(name)).starts.length)return {opened:true,editor:'WXSClient',saved:false};
      return {ok:false,opened:false,requested:true,code:'DRAFT_WINDOW_UNCONFIRMED'};
    }
    return {opened:true,page:page.context().pages().filter(p=>allowed(p,origin)).indexOf(popup),path:new URL(popup.url()).pathname};
  }
  if(op==='inspect'){
    const words=[].concat(contains??[]);
    const controls=await frame.locator('a,button,input,select,[role],[title],iframe').filter({visible:true}).evaluateAll((nodes,words)=>{
      const out=new Set();
      for(const n of nodes){
        if(n.closest('tr,[role=row],[role=gridcell]')||n.getRootNode().host?.hasAttribute('data-neis-control')||n.type==='password')continue;
        const label=(n.getAttribute('aria-label')||n.title||n.placeholder||n.innerText||'').trim().replace(/\s+/g,' ');
        if(!label||label.length>100||(words.length&&!words.some(w=>label.includes(w))))continue;
        out.add((n.getAttribute('role')||n.tagName)+' '+label);
        if(out.size>=36)break;
      }
      return [...out];
    },words);
    const labels=await frame.evaluate(words=>[...new Set([...document.querySelectorAll('div,span')]
      .filter(n=>!n.childElementCount&&n.getClientRects().length&&!n.closest('tr,[role=grid],[role=row]'))
      .map(n=>n.innerText?.trim()).filter(t=>t&&t.length<=32&&(words.length?words.some(w=>t.includes(w)):/문서|공람|업무메뉴|조회|검색|결재|기안|제출/.test(t))))].slice(0,24),words);
    const tableHeaders=await frame.locator('th:not([scope=row]),[role=columnheader],thead td').filter({visible:true})
      .evaluateAll((nodes,words)=>[...new Set(nodes.map(n=>n.innerText.trim()).filter(t=>t&&t.length<=60&&(!words.length||words.some(w=>t.includes(w)))))].slice(0,32),words);
    const folders={};
    for(const name of ['기안','결재'].filter(n=>words.includes(n))){
      const folder=frame.getByText(name,{exact:true}).filter({visible:true});
      const count=await folder.count();
      folders[name]=count===1?await folder.evaluate(folderInfo,{},{timeout:1500}):{count};
    }
    return {controls,labels,tableHeaders,...(Object.keys(folders).length?{folders}:{}),framesByPath:page.frames().filter(f=>allowed(f,origin)).map(f=>new URL(f.url()).pathname)};
  }
  const visible=loc=>loc.filter({visible:true});
  if(op==='rows'){
    if(!await activeFrame(page,frame))fail('DOCUMENT_TAB_INACTIVE');
    if(input.row&&!input.columns&&origin===origins.edufine&&new URL(frame.url()).pathname.endsWith('/retrieveTmprCstdyDocList.do')){
      const link=await unique(frame.getByText(input.row,{exact:true}));
      const detail=await link.evaluate(n=>{
        const a=n.closest('td a');
        if(!a||a.innerText.trim()!==n.innerText.trim())return null;
        const cells=[...a.closest('tr').cells];
        return {dates:cells.map(c=>c.innerText.trim()).filter(t=>/^\d{4}[.\/-]\s?\d{1,2}[.\/-]\s?\d{1,2}[.\d\s:]*$/.test(t))};
      });
      if(!detail)fail('PORTAL_TARGET_INVALID');
      return detail;
    }
    if(input.columns){
      let tables=visible(frame.locator('table,[role=grid],[role=table]'));
      for(const name of new Set([...input.columns,...(input.value?['제목']:[])]))
        tables=tables.filter({has:visible(frame.locator('th:not([scope=row]),[role=columnheader],thead td'))
          .filter({hasText:new RegExp('^\\s*'+name.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')+'\\s*$')})});
      if(await tables.count()!==1)fail('ACTION_COLUMNS_UNVERIFIED');
      const result=await tables.evaluate(projectRows,{...input,titleTerm:input.value},{timeout:2000});
      if(result.error)fail(result.error);
      if(!input.expect&&!input.group&&result.truncated)result.nextOffset=(input.offset??0)+result.rows.length;
      return result;
    }
    const rows=visible(frame.locator('tr,[role=row]'));
    return rows.evaluateAll((nodes,{words,offset,titleTerm})=>{
      const normalize=s=>s.replace(/\s+/g,' ').toLowerCase();
      const terms=words.map(normalize),items=[];
      let total=0;
      for(const n of nodes){
        if(terms.length){
          const text=normalize(n.innerText);
          if(!terms.some(term=>text.includes(term)))continue;
        }
        const title=n.querySelector('a.ellipsisTitle')?.innerText.trim()||[...n.querySelectorAll('a,[role=link]')].map(a=>a.innerText.trim()).find(Boolean);
        if(!title||titleTerm&&!normalize(title).includes(normalize(titleTerm)))continue;
        if(total>=offset&&items.length<16)items.push(title);
        total++;
      }
      const next=offset+items.length;
      return {items,total,offset,truncated:next<total,...(next<total?{nextOffset:next}:{})};
    },{words:[].concat(contains??[]),offset:input.offset??0,titleTerm:input.value});
  }
  if(op==='findDocuments'){
    if(origin!==origins.edufine)fail('DOCUMENT_SEARCH_REQUIRED');
    const title=frame.getByLabel('제목',{exact:true}).filter({visible:true});
    const year=frame.locator('select[title*="년도"],select[title*="년 선택"]').filter({visible:true});
    const dates=()=>frame.locator('input[title$="일자시작"]:visible,input[title$="일자종료"]:visible').evaluateAll(ns=>ns.map(n=>n.value));
    if(await title.count()!==1||!await title.evaluate(n=>n.type==='text'&&!n.readOnly))fail('DOCUMENT_SEARCH_REQUIRED');
    const submit=await unique(frame.getByText('조회',{exact:true}));
    if(!await activeFrame(page,frame))fail('DOCUMENT_TAB_INACTIVE');
    if(input.year){
      if(await year.count()!==1||!await year.evaluate((n,y)=>[...n.options].some(o=>o.text===y),String(input.year)))fail('DOCUMENT_YEAR_UNAVAILABLE');
      await check();
      await withStableTarget(page,year,{timeout:3000},node=>node.selectOption({label:String(input.year)},{timeout:3000}));
    }
    await check();
    await withStableTarget(page,title,{timeout:3000},node=>node.fill(input.value,{timeout:3000}));
    const period=await dates();
    if(input.year&&(period.length!==2||period[0]!==input.year+'-01-01'||period[1]!==input.year+'-12-31'))fail('DOCUMENT_PERIOD_UNVERIFIED');
    await check();
    // A hash update fires framenavigated but leaves the old list in place.
    const old=await frame.evaluateHandle(()=>document);
    try{
      const changed=page.waitForEvent('framenavigated',{predicate:f=>f===frame,timeout:7500}).catch(()=>null);
      await withStableTarget(page,submit,{timeout:3500},node=>node.click({timeout:3500}));
      if(!await changed||await old.evaluate(d=>d===document).catch(()=>false))fail('DOCUMENT_REFRESH_UNVERIFIED');
    }finally{await old.dispose();}
    await frame.waitForLoadState('domcontentloaded',{timeout:6000});
    await check();
    if(await title.inputValue({timeout:2000})!==input.value||JSON.stringify(await dates())!==JSON.stringify(period))fail('DOCUMENT_REFRESH_UNVERIFIED');
    const results=await perform({page,frame,origin,input:{...input,op:'rows'},outputDir,check});
    return {frame:page.frames().filter(f=>allowed(f,origin)).indexOf(frame),period,...results};
  }
  if(op==='search'){
    const field=await unique(frame.getByRole('textbox',{name,exact:true}).or(frame.getByPlaceholder(name,{exact:true})));
    if(!await field.evaluate(n=>['search','text'].includes(n.type)&&!!n.closest('form,[role=search],.search')&&!n.readOnly))fail('PORTAL_TARGET_INVALID');
    await check();
    await withStableTarget(page,field,{timeout:3000},node=>node.fill(input.value,{timeout:3000}));
    return {filled:true};
  }
  if(['desktopBody','desktopDocument','referenceDocument'].includes(op)&&origin===origins.edufine){
    const link=await unique(frame.getByText(row,{exact:true}));
    const title=await link.evaluate(n=>n.closest('td a')?.title);
    const receipt=()=>link.evaluate(n=>{
      const tr=n.closest('tr');
      if(!n.closest('a')?.title.includes('문서등록대장문서열기')||!tr?.querySelector('img[alt^="수신문서"]'))return null;
      const cell=[...tr.cells].find(c=>/^-?\d+$/.test(c.innerText.trim())&&c.title.endsWith('-'+c.innerText.trim()));
      return cell?.title||null;
    });
    const listed=await receipt();
    const number=listed||title?.match(/접수문서번호\s*:\s*([^\r\n]+?-\d+)\s+공람문서열기/)?.[1];
    if(!number)fail('WXS_RECEIPT_REQUIRED');
    const validateRow=async()=>{
      await check();
      if(await receipt()!==listed||await link.evaluate(n=>n.closest('td a')?.title)!==title)fail('PORTAL_TARGET_INVALID');
    };
    const work=input.op==='referenceDocument'?outputDir:undefined;
    if(input.op==='referenceDocument'&&!work)fail('ACTION_OUTPUT_REQUIRED');
    const format=input.format??'odt';
    const tr=link.locator('xpath=ancestor::tr[1]');
    const label=format==='pdf'?/^(?:본문\s*)?(?:배포\s*\(PDF 형식\)|PDF(?:\s*(?:저장|다운로드|내려받기))?)$/i:
      /^(?:본문\s*)?ODT(?:\s*(?:저장|다운로드|내려받기))?$/i;
    const direct=tr.getByRole('link',{name:label}).or(tr.getByRole('button',{name:label})).filter({visible:true});
    // This command can run in a session that predates the work directory option.
    if(!require('../../scripts/wxs-body.cjs').documentDirectory)for(const file of ['../../scripts/wxs-body.cjs','./portal-download.cjs','./attachment-view.cjs'])delete require.cache[require.resolve(file)];
    const wxs=require('../../scripts/wxs-body.cjs');
    let body;
    if(await direct.count()){
      const target=await unique(direct);
      const outputDir=await wxs.documentDirectory(row,work);
      body=await require('./portal-download.cjs').saveDocument(page,target,{origin,outputDir,beforeSave:validateRow,bodyFormat:format});
    }else{
      if(format==='pdf')fail('NATIVE_PDF_NOT_OFFERED');
      body=await wxs.saveBody(row,number,async()=>{
        await validateRow();
        await withStableTarget(page,link,{timeout:3500},node=>node.click({timeout:3500}));
      },validateRow,work);
    }
    if(op==='desktopBody')return body;
    const attachments=input.attachments?.length===0?[]:await require('./attachment-view.cjs')({page,frame,link,origin,body,check:validateRow,unique,only:input.attachments});
    if(input.preview){
      const {preview}=require('../../scripts/gwe-talk.cjs');
      const excerpts=[];
      for(const item of [body,...attachments].slice(0,5)){
        await check();
        const name=require('node:path').basename(item.file);
        try{excerpts.push(preview({localPath:item.file,name},input.preview));}
        catch(e){excerpts.push({name,code:e.safeCode||'PREVIEW_UNAVAILABLE'});}
      }
      return {body,attachments,verified:true,excerpts,more:Math.max(0,attachments.length-4)};
    }
    return {body,attachments,verified:true};
  }
  if(op==='download'&&name==='PC저장'&&row){
    const link=await unique(frame.getByText(row,{exact:true}));
    if(!await link.evaluate(n=>!!n.closest('td a')&&n.closest('a').title.includes('문서열기')))fail('PORTAL_TARGET_INVALID');
    const tr=link.locator('xpath=ancestor::tr[1]');
    const box=tr.locator('input[type=checkbox]');
    const checked=frame.locator('tbody input[type=checkbox]:checked');
    await unique(frame.locator('img[title="PC저장"]'));
    if(await box.count()!==1||await checked.count()>Number(await box.isChecked()))fail('CHECK_SELECTION');
    await check();
    // PC저장 is a bulk action with no verifiable response URL. Leave selection intact.
    fail('QUIET_DOWNLOAD_UNAVAILABLE');
  }
  if(op==='open'&&!row&&['기안','결재'].includes(name)){
    const target=await unique(frame.getByText(name,{exact:true}));
    const state=()=>target.evaluate(folderInfo,null,{timeout:1400});
    const info=await state();
    if(!info.expandable)fail('PORTAL_NOT_SUPPORTED');
    if(!info.expanded){
      await check();
      const current=await state();
      if(!current.expandable||current.expanded||current.nexa!==info.nexa||current.treeLabel!==info.treeLabel||current.nexa&&current.marker!=='Expand')fail('PORTAL_FOLDER_CHANGED');
      const handle=await target.evaluateHandle((n,nexa)=>nexa?n.closest('.StaticControl.treeitemtext')?.parentElement
        ?.querySelector(':scope > .TreeItemIconControl.treeitembutton'):n,info.nexa&&!info.treeLabel,{timeout:1600});
      try{
        const toggle=handle.asElement();
        if(!toggle||!await toggle.isVisible())fail('PORTAL_TOGGLE_HIDDEN');
        await withTarget(page,toggle,()=>toggle.click({timeout:3000}));
      }finally{await handle.dispose();}
      await check();
      const deadline=Date.now()+900;
      do{
        const after=await state();
        if(after.expandable&&after.expanded)return {opened:true,expanded:true};
        await new Promise(resolve=>setTimeout(resolve,75));
        await check();
      }while(Date.now()<deadline);
      fail('PORTAL_EXPANSION_UNVERIFIED');
    }
    return {opened:true,expanded:true};
  }
  // 임시저장 is also a write action inside the editor. Only the main tree's
  // visible leaf may open the list; never fall back to a same-named button.
  if(op==='open'&&['공용서식','샘플서식','임시저장','결재대기','문서진행','결재예정문서'].includes(name)){
    if(row||origin!==origins.edufine||frame!==page.mainFrame()||!new URL(frame.url()).pathname.endsWith('/main.do'))fail('PORTAL_NOT_SUPPORTED');
    const leaf=frame.locator('.GridCellControl.cell > .CellTreeItemControl.celltreeitem > .nexasimplecontainer > .StaticControl.treeitemtext')
      .getByText(name,{exact:true}).filter({visible:true});
    if(await leaf.count()!==1)fail('PORTAL_TARGET_INVALID');
    const handle=await leaf.elementHandle({timeout:1600});
    try{
      await check();
      if(!await handle.evaluate((n,label)=>n.matches('div.nexacontentsbox')&&n.innerText.trim()===label&&
        n.closest('.CellTreeItemControl.celltreeitem')?.getAttribute('aria-label')?.trim()===label&&
        !n.closest('form,table,a,button,input,[role=dialog],[role=button],[role=row],[contenteditable=true],[aria-disabled=true],[disabled]'),name))
        fail('PORTAL_TARGET_INVALID');
      await withTarget(page,handle,()=>handle.click({timeout:3000}));
      return {opened:true};
    }finally{await handle.dispose();}
  }
  if(op==='open'&&['반려','재작성','결재요청','상신','제출'].includes(name))fail('PORTAL_NOT_SUPPORTED');
  const scope=row?(await unique(frame.getByText(row,{exact:true}))).locator('xpath=ancestor::*[self::tr or @role="row"][1]'):frame;
  const tabs=scope.locator('.btn_MDI_Tab').getByText(name,{exact:true}).filter({visible:true});
  const mainMenu=op==='open'&&name==='업무메뉴'&&!row&&frame===page.mainFrame()?frame.getByRole('button',{name,exact:true}).filter({visible:true}):null;
  const target=await unique(mainMenu&&await mainMenu.count()===1?mainMenu:op==='open'&&!row&&await tabs.count()?tabs:scope.getByText(name,{exact:true}).or(scope.getByRole('button',{name,exact:true})));
  await check();
  const click=async()=>{
    if(!await target.evaluate((n,o)=>{
      const a=n.closest('a[href]');
      return location.origin===o&&(!a||a.origin===o||a.protocol==='javascript:')&&!n.closest('[aria-disabled=true],[disabled]');
    },origin))fail('PORTAL_TARGET_INVALID');
    await check();
    return withStableTarget(page,target,{timeout:3500},node=>node.click({timeout:3500}));

  };
  if(op==='download'&&/^(문서저장|다운로드|내려받기|본문저장|첨부파일 다운로드)$/.test(name)){
    return require('./portal-download.cjs').saveDocument(page,target,{outputDir,origin,beforeSave:check});
  }
  if(op==='open'&&row===name&&origin===origins.edufine&&new URL(frame.url()).pathname.endsWith('/retrieveTmprCstdyDocList.do')){
    if(!await activeFrame(page,frame)||!await target.evaluate((n,t)=>{
      const a=n.closest('td a'),norm=s=>s.trim().replace(/\s+/g,' ');
      return !!a&&norm(a.innerText)===norm(t)&&norm(a.title)===norm(t+' 새창열기');
    },row))fail('PORTAL_TARGET_INVALID');
    const {reused}=await editor.openOnce(name,click,check,true);
    return {opened:true,reused};
  }
  if(op==='open'&&row===name&&name.length>12&&await target.evaluate(n=>!!n.closest('td a')&&n.closest('a').title.includes('문서열기'))){
    return editor.withViewer(name,click,check);
  }
  if(op==='open'&&name==='업무담당확인'&&!row&&frame===page.mainFrame()&&origin===origins.edufine){
    if(!await target.evaluate(n=>!!n.closest('[role=treeitem],[role=tree],[role=menu],nav')&&!n.closest('table,form,[role=dialog]')))fail('PORTAL_TARGET_INVALID');
    await click();
    return {opened:true};
  }
  // Only list views. Commands such as 결재, 반려, 기안, 재작성 or 임시저장 are not navigation.
  if(op==='open'&&!row&&/^(결재현황|결재(?:진행|완료|대기|요청)함|(?:결재진행|결재완료|결재대기|결재요청|반려|미완료|중단한|임시저장|자동저장|기안|제출대상|제출완료)문서|기안함|반려함|임시저장함|제출현황|제출목록)$/.test(name.replace(/\s/g,''))){
    if(!await target.evaluate(n=>!n.closest('form button[type=submit],input[type=submit],[role=dialog],tr,[role=row]')))fail('PORTAL_TARGET_INVALID');
    await click();
    return {opened:true};
  }
  if(op==='open'&&/^(메인페이지로 이동|공람|공람함|공람완료|공람대기|공람이력|공람문서|문서관리|문서함|업무메뉴|내문서함|공람게시판|문서등록대장|문서등록대장\(다년도검색\)|문서대장|접수함|문서접수대장|접수대장|접수문서|접수문서함|업무관리|목록|문서조회|조회|검색|다음|이전|더보기|문서정보|첨부파일|본문보기|문서보기)$/.test(name)){
    await click();
    return {opened:true};
  }
  fail('PORTAL_NOT_SUPPORTED');
}
module.exports={validate,run};
