'use strict';
// Project in the document so other cells never cross the browser boundary.
function projectRows(table,{columns,offset=0,group,expect,contains,titleTerm}){
  const invalid={error:'ACTION_COLUMNS_UNVERIFIED'};
  const shown=n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&!n.closest('[aria-hidden=true]');
  if(table.closest('[aria-busy=true]')||table.querySelector('[role=grid],[role=table],table,[rowspan]:not([rowspan="1"]),[aria-rowspan]:not([aria-rowspan="1"])'))return invalid;
  const rows=[...table.querySelectorAll('tr,[role=row]')].filter(shown);
  const cells=row=>[...row.querySelectorAll('td,th,[role=columnheader],[role=rowheader],[role=cell],[role=gridcell]')];
  const header=c=>c.matches('th:not([scope=row]),[role=columnheader],thead td');
  if(!rows.length)return invalid;
  const head=cells(rows[0]);
  if(!head.some(header))return invalid;
  const labels=head.map(c=>shown(c)&&header(c)?c.innerText.trim():'');
  const positions=columns.map(c=>labels.indexOf(c));
  if(positions.some((p,i)=>p<0||labels.lastIndexOf(columns[i])!==p))return invalid;
  // Hidden cells still occupy their DOM slot. Reject spans, sparse rows, and
  // conflicting ARIA indices rather than silently reading a neighbouring field.
  // A virtual grid may collapse multiple logical columns into a single
  // displayed cell. Accept this only for one-to-one, aligned visual columns.
  const merged=head.some(c=>Number(c.getAttribute('aria-colspan'))>1);
  const valid=line=>line.length===head.length&&line.every((c,i)=>
    (!c.hasAttribute('colspan')||c.getAttribute('colspan')==='1')&&
    (!merged||table.matches('[role=grid]')&&c.offsetWidth>0&&c.offsetWidth===head[i].offsetWidth&&
      Math.abs(c.getBoundingClientRect().left-head[i].getBoundingClientRect().left)<1)&&
    (!c.hasAttribute('aria-colspan')||c.getAttribute('aria-colspan')==='1'||(line===head&&merged&&Number(c.getAttribute('aria-colspan'))>1))&&
    c.getAttribute('aria-colindex')===head[i].getAttribute('aria-colindex')&&
    (!c.hasAttribute('aria-colindex')||Number(c.getAttribute('aria-colindex'))===i+1));
  if(!valid(head))return invalid;
  const title=labels.indexOf('제목');
  if(titleTerm&&(title<0||labels.lastIndexOf('제목')!==title))return invalid;
  const normalized=s=>s.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase();
  const terms=contains&&[].concat(contains).map(normalized);
  const source=rows.slice(1);
  const selected=titleTerm||terms?[]:source;
  if(selected!==source)for(const row of source){
    const line=cells(row);
    if(!valid(line)||line.some(header)||titleTerm&&!shown(line[title]))return invalid;
    if(titleTerm&&!normalized(line[title].innerText).includes(normalized(titleTerm)))continue;
    if(!terms||terms.some(t=>normalized(row.innerText).includes(t)))selected.push(row);
  }
  const rendered=selected.length, reported=table.getAttribute('aria-rowcount');
  const groups=new Map(),output=[];
  const checks=expect&&Object.entries(expect).map(([key,value])=>[columns.indexOf(key),value]);
  let exceptions=0;
  const batch=group||checks?selected:selected.slice(offset,offset+20);
  for(const row of batch){
    const line=cells(row);
    if(!valid(line)||line.some(header)||positions.some(p=>!shown(line[p]))||
       row.getAttribute('aria-colindex')!==rows[0].getAttribute('aria-colindex'))return invalid;
    const values=positions.map(p=>line[p].innerText.trim());
    if(values.some(v=>v.length>500))return invalid;
    if(checks){
      if(checks.some(([i,v])=>values[i]!==v)){
        exceptions++;
        if(exceptions<=20)output.push(values);
      }
      continue;
    }
    if(!group){output.push(values);continue;}
    const key=JSON.stringify(values);
    if(!groups.has(key))groups.set(key,{values,count:0});
    groups.get(key).count++;
  }
  if(checks)return {columns,rendered,reported,matched:rendered-exceptions,exceptions,rows:output,truncated:exceptions>20};
  if(group)return {columns,rendered,reported,groups:[...groups.values()].slice(0,20),truncated:groups.size>20};
  return {columns,rendered,reported,rows:output,truncated:rendered>offset+20};
}

module.exports={projectRows};
