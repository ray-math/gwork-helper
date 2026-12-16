'use strict';

// One DOM read. Do not export neighbouring columns, infer units or sum a virtual grid.
function snapshot({origin,terms}){
  const fail=error=>({error});
  if(location.origin!==origin)return fail('BUDGET_UNAVAILABLE');
  const visible=n=>n.getClientRects().length&&n.checkVisibility({opacityProperty:true,visibilityProperty:true})&&
    !n.closest('[hidden],[aria-hidden=true],[inert]');
  const all=(n,q)=>Array.from(n.querySelectorAll(q)).filter(visible);
  if(all(document,'[aria-busy=true],dialog[open],[role=dialog],[role=alertdialog],input[type=password],.cl-loadmask').length)
    return fail('BUDGET_NOT_READY');
  const norm=s=>s.normalize('NFC').replace(/\s+/g,'').toLowerCase();
  const text=n=>n.innerText.trim().replace(/\s+/g,' ');
  const project=/^(?:(?:세부|단위|정책)?사업|세부항목|원가통계비목|예산과목|산출내역|부서)(?:명)?$/;
  const amount=/^(?:예산액|예산현액|배정액|배정예산액|집행액|지출액|원인행위액|(?:집행|가용|예산|지출|배정)?잔액|(?:집행|지출|사용)가능액|가용예산액)$/;
  const unit=/\((백만원|천원|원)\)$/;
  const tables='table,[role=table],[role=grid],[role=treegrid],.Grid';
  const candidates=[];
  for(const table of all(document,tables)){
    const rows=all(table,'tr,[role=row],.GridRowControl').filter(n=>n.closest(tables)===table);
    if(!rows.length)continue;
    const cells=row=>all(row,'th,td,[role=columnheader],[role=gridcell],[role=cell],[role=rowheader],.GridCellControl');
    const head=cells(rows[0]);
    if(!head.length||!head.every(c=>c.matches('th,[role=columnheader],thead td,.GridBandControl.head .GridCellControl')))continue;
    const labels=head.map(c=>norm(text(c)).replace(unit,''));
    if(!labels.some(l=>project.test(l))||!labels.some(l=>amount.test(l)&&l!=='잔액'||/예산/.test(l)))continue;
    const indices=labels.flatMap((l,i)=>project.test(l)||amount.test(l)?[i]:[]);
    candidates.push({table,head,labels,indices,rows:rows.slice(1),cells});
  }
  if(candidates.length!==1)return fail(candidates.length?'BUDGET_AMBIGUOUS':'BUDGET_NOT_FOUND');
  const {table,head,labels,indices,rows,cells}=candidates[0];
  const columns=indices.map(i=>text(head[i]));
  const units=columns.map(c=>norm(c).match(unit)?.[1]).filter(Boolean);
  const caption=table.querySelector(':scope > caption');
  const declared=caption&&visible(caption)&&norm(text(caption)).match(/단위[:：](백만원|천원|원)/);
  if(declared)units.push(declared[1]);
  const invalid=fail('BUDGET_COLUMNS_UNVERIFIED');
  if(indices.length>12||!indices.some(i=>amount.test(labels[i]))||
    new Set(indices.map(i=>labels[i])).size!==indices.length||new Set(units).size>1||
    table.querySelector(tables)||rows.length>3000)return invalid;
  const aligned=line=>line.length===head.length&&line.every((cell,i)=>{
    if(['colspan','rowspan','aria-colspan','aria-rowspan'].some(a=>cell.hasAttribute(a)&&cell.getAttribute(a)!=='1'))return false;
    const a=cell.getBoundingClientRect(),b=head[i].getBoundingClientRect();
    return a.width>0&&Math.abs(a.left-b.left)<1&&Math.abs(a.width-b.width)<1&&
      cell.getAttribute('aria-colindex')===head[i].getAttribute('aria-colindex');
  });
  if(!aligned(head))return invalid;
  const result={scope:'rendered',columns,unit:declared?.[1]||null,rows:[],rendered:rows.length,
    reported:table.getAttribute('aria-rowcount'),matched:0,excludedSummaries:0,truncated:false};
  const words=terms.map(norm);
  for(const row of rows){
    if(row.closest('tfoot,.GridBandControl.summary')){result.excludedSummaries++;continue;}
    const line=cells(row);
    if(!aligned(line)||line.some(c=>c.matches('[role=columnheader]')))return invalid;
    const keys=indices.filter(i=>project.test(labels[i])).map(i=>norm(text(line[i])));
    if(keys.some(v=>/^(합계|소계|총계)$/.test(v))){result.excludedSummaries++;continue;}
    if(!keys.some(Boolean))return invalid;
    if(words.length&&!words.some(w=>keys.some(k=>k.includes(w))))continue;
    const values=indices.map(i=>text(line[i]));
    if(values.some((v,j)=>v.length>120||amount.test(labels[indices[j]])&&
      !/^(?:|-|[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?: ?원)?)$/.test(v)))return invalid;
    result.matched++;
    if(result.rows.length<20)result.rows.push(values);
  }
  result.truncated=result.matched>result.rows.length;
  return result;
}

async function run({page,frame,origin,input,check}){
  const fail=safeCode=>{throw Object.assign(Error(safeCode),{safeCode});};
  if(origin!=='https://klef.gwe.go.kr'||frame.page()!==page)fail('BUDGET_UNAVAILABLE');
  const terms=input.contains??[];
  if(input.op!=='budget'||Object.keys(input).some(k=>!['op','page','frame','contains'].includes(k))||
    !Array.isArray(terms)||terms.length>8||input.contains!==undefined&&!terms.length||
    terms.some(t=>typeof t!=='string'||!t.trim()||t.length>200))fail('PORTAL_INPUT_INVALID');
  await check();
  for(let f=frame;f!==page.mainFrame();f=f.parentFrame()){
    if(!f||new URL(f.url()).origin!==origin)fail('BUDGET_UNAVAILABLE');
    const el=await f.frameElement();
    try{
      if(!await el.evaluate(n=>{
        const r=n.getBoundingClientRect();
        return n.checkVisibility({opacityProperty:true,visibilityProperty:true})&&
          document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===n;
      }))fail('DOCUMENT_TAB_INACTIVE');
    }finally{await el.dispose();}
  }
  const result=await frame.evaluate(snapshot,{origin,terms});
  await check();
  if(result.error)fail(result.error);
  return result;
}
module.exports={run};
