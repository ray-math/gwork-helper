'use strict';
const {randomUUID}=require('node:crypto');
// Reuse the guard for this Playwright page across hot module reloads.
const installed=globalThis[Symbol.for('gwork-helper.takeover.pages')]??=new WeakMap();
const installing=globalThis[Symbol.for('gwork-helper.takeover.installing')]??=new WeakMap();
function busy(){throw Object.assign(new Error('SESSION_BUSY'),{safeCode:'SESSION_BUSY'});}
function manual(){throw Object.assign(new Error('MANUAL_CONTROL'),{safeCode:'MANUAL_CONTROL'});}

// Only an observed, marked click can carry control across one same-origin navigation.
function mount({key,initial,origin}){
  if(location.origin!==origin || window[key])return;
  // Scrolling alone does not transfer ownership. Actual edits still emit input.
  const events=['pointerdown','mousedown','click','keydown','beforeinput','input','paste'];
  if(window.top!==window){
    try{if(window.top.location.origin!==origin)return;}catch{return;}
    const relay=e=>window.top[key]?.('input',e);
    for(const type of events)window.addEventListener(type,relay,{capture:true,passive:false});
    Object.defineProperty(window,key,{value:(op,node)=>window.top[key]?.(op,node)});
    return;
  }
  const marker=key+'_nav';
  let recycling=false, userEdited=false, state=initial, intended=null, approvedClick=false, task=false, expiryTimer;
  try{
    const expiry=Number(sessionStorage.getItem(marker));
    const kind=sessionStorage.getItem(marker+'_kind')||'navigate';
    sessionStorage.removeItem(marker+'_kind');
    task=expiry>Date.now()&&sessionStorage.getItem(marker+'_task')==='1';
    sessionStorage.removeItem(marker);
    sessionStorage.removeItem(marker+'_task');
    if(initial==='paused'&&expiry>Date.now()&&performance.getEntriesByType('navigation')[0]?.type===kind)state='idle';
  }catch{}
  window.addEventListener('pagehide',()=>{
    if((approvedClick&&state==='busy')||(recycling&&state==='idle')){
      try{
        sessionStorage.setItem(marker,String(Date.now()+5000));
        sessionStorage.setItem(marker+'_kind',recycling?'reload':'navigate');
        sessionStorage.setItem(marker+'_task',task?'1':'0');
      }catch{}
    }
  });
  const host=document.createElement('div');
  const root=host.attachShadow({mode:'open'});
  const badge=document.createElement('button');
  badge.type='button';
  host.setAttribute('data-neis-control','');
  host.style.cssText='all:initial!important;position:fixed!important;right:14px!important;bottom:14px!important;z-index:2147483647!important;display:block!important;isolation:isolate!important;pointer-events:none!important';
  const css=document.createElement('style');
  css.textContent=`
  .dock[hidden]{display:none}
  .dock{--accent:#adcaff;--tint:38,65,151;overflow:hidden;isolation:isolate;
    position:relative;display:grid;grid-template-columns:20px 92px;gap:6px;place-content:center;align-items:center;width:146px;height:42px;box-sizing:border-box;
    color:#fff;font:600 13px/1.25 "Segoe UI","Malgun Gothic",sans-serif;letter-spacing:-.3px;
    white-space:nowrap;border-radius:24px;border:1px solid #ffffff80;
    background:radial-gradient(ellipse at top left,rgba(var(--tint),.93),transparent 85%),linear-gradient(152deg,#132739ea,#0c1427e6);
    box-shadow:inset 0 1px 0 #ffffff40,inset 0 -1px 0 #ffffff14,0 5px 18px #10203633,0 1px 3px #10203633;
    backdrop-filter:blur(18px) saturate(155%);color-scheme:light}
  .dock[data-owner=user]{pointer-events:auto;--accent:#7af4ca;--tint:10,88,75}
  @media(prefers-reduced-motion:no-preference) and (forced-colors:none){
    .dock[data-returning][data-owner=ai]::before{
      content:"";position:absolute;inset:-12px -20px;z-index:-1;pointer-events:none;
      background:radial-gradient(ellipse 40% 65% at 40% 82%,#42e4ca70,transparent),
        linear-gradient(115deg,transparent 21%,#3ba2ff60 43%,#a1ecff99 50%,#6771ff75 60%,transparent 78%);
      animation:aurora .56s cubic-bezier(.24,.64,.36,1) both}
    @keyframes aurora{
      from{transform:translateX(-75%);opacity:0}
      32%{opacity:.88}
      to{transform:translateX(80%);opacity:0}
    }
  }
  .status,.action{grid-area:1/2;text-align:center}
  svg{grid-area:1/1;color:var(--accent);filter:drop-shadow(0 0 5px color-mix(in srgb,var(--accent) 40%,transparent))}
  .action{opacity:0}
  button{all:unset!important;position:absolute!important;inset:0!important;cursor:pointer!important;
    border-radius:inherit!important;opacity:0!important;overflow:hidden!important}
  .dock:has(:focus-visible){outline:2px solid #376df0;outline-offset:2px}
  button[hidden]{display:none!important}
  .dock[data-owner=user]:is(:hover,:has(:focus-visible)) .status{opacity:0}
  .dock[data-owner=user]:is(:hover,:has(:focus-visible)) .action{opacity:1}
  @media(hover:hover) and (prefers-reduced-motion:no-preference){
    .dock[data-owner=user]:hover:not(:has(:focus-visible)) :is(.status,.action){transition:opacity .08s ease .15s}
  }
  @media(forced-colors:active){.dock{border:2px solid ButtonText}.dock:focus-within{outline-color:Highlight}}
  `;
  const dock=document.createElement('div');
  dock.className='dock';
  const status=document.createElement('span');
  status.className='status';
  status.setAttribute('role','status');
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [name,value] of Object.entries({width:20,height:20,viewBox:'0 0 24 24',fill:'currentColor','aria-hidden':'true'}))icon.setAttribute(name,value);
  const glyph=document.createElementNS(icon.namespaceURI,'path');
  icon.append(glyph);

  const action=document.createElement('span');
  action.className='action';
  action.setAttribute('aria-hidden','true');
  action.textContent='AI에게 맡기기';
  badge.setAttribute('aria-label',action.textContent);
  dock.append(icon,status,action,badge);
  root.append(css,dock);
  let painted;
  function paint(mode){
    if(mode==='idle'&&task)mode='busy';
    if(painted===mode)return;
    painted=mode;
    dock.hidden=mode==='idle';
    const manual=mode==='paused';
    if(!manual){delete dock.dataset.reason;badge.removeAttribute('title');}
    const owner=manual?'user':mode==='idle'?'idle':'ai';
    if(dock.dataset.owner==='user'&&owner==='ai'&&matchMedia('(prefers-reduced-motion:no-preference) and (forced-colors:none)').matches)dock.dataset.returning='';
    else if(owner!=='ai')delete dock.dataset.returning;
    dock.dataset.owner=owner;
    glyph.setAttribute('d',manual?'M12 2a5 5 0 1 0 0 10 5 5 0 1 0 0-10M3 21c0-5 4-7 9-7s9 2 9 7v1H3z':'M10 2Q11 11 20 12Q11 13 10 22Q9 13 0 12Q9 11 10 2M19 0Q19.6 4.4 24 5Q19.6 5.6 19 10Q18.4 5.6 14 5Q18.4 4.4 19 0');
    status.textContent=manual?'직접 사용 중':dock.hidden?'':'AI 작업 중';
    badge.hidden=!manual;
    badge.setAttribute('aria-description',status.textContent);
  }
  dock.addEventListener('animationend',e=>{
    if(e.animationName==='aurora')delete dock.dataset.returning;
  });
  let timer;
  // Task lifetime only controls presentation. It never grants permission to act.
  function setTask(active){
    task=active;
    clearTimeout(timer);
    clearTimeout(expiryTimer);
    if(task)expiryTimer=setTimeout(()=>setTask(false),300000);
    paint(state);
  }
  function set(next){
    if(state===next&&dock.dataset.owner)return;
    const prev=state;
    state=next;
    clearTimeout(timer);
    if(task&&next==='idle'){
      setTask(true);
    }else if(prev==='busy'&&next==='idle'){
      // Release ownership immediately. Coalesce only the visual end of short bursts.
      timer=setTimeout(()=>paint('idle'),350);
    }else{
      paint(next);
    }
  }
  function explainPause(text,reason){
    dock.dataset.reason=reason;
    badge.title=text;
    badge.setAttribute('aria-description',text);
  }
  setTask(task);
  if(state==='paused')explainPause('화면 변경 · 대기','navigation');
  // A framework may replace the root's children during menu changes.
  // Restore the same badge and state without monitoring the whole subtree.
  const attach=()=>{
    const root=document.documentElement;
    if(root&&!host.isConnected){
      root.append(host);
      observer.observe(root,{childList:true});
    }
  };
  const observer=new MutationObserver(attach);
  observer.observe(document,{childList:true});
  if(document.documentElement)attach();
  else document.addEventListener('DOMContentLoaded',attach,{once:true});
  badge.addEventListener('click',e=>{
    if(e.isTrusted&&state==='paused')set('idle');
  });
  const actionable=[
    'button,input,textarea,select,option,label,a[href],summary,canvas',
    '[contenteditable]:not([contenteditable=false]),[draggable=true],[tabindex]:not([tabindex="-1"])',
    '[onclick],[onmousedown],[onpointerdown],[role^="menuitem"]',
    ...'button link tab option treeitem gridcell row checkbox radio switch slider combobox textbox'.split(' ').map(r=>'[role~="'+r+'"]')
  ].join(',');
  // A menu's text node can be visually present but transparent to hit testing.
  // Accept only the immediate hit-test ancestor at the marked text's own point.
  // Never exempt a sibling, the rest of the button, or another frame.
  let activation=null;
  function onMarkedText(e){
    if(!intended?.isConnected||intended.ownerDocument!==e.target?.ownerDocument||
       !['pointerdown','mousedown','click'].includes(e.type)||e.button!==0)return false;
    const view=intended.ownerDocument.defaultView;
    if(view.getComputedStyle(intended).pointerEvents!=='none')return false;
    let parent=intended.parentElement;
    while(parent&&view.getComputedStyle(parent).pointerEvents==='none')parent=parent.parentElement;
    if(parent!==e.target||!parent?.matches(actionable)||!intended.checkVisibility({visibilityProperty:true,opacityProperty:true}))return false;
    return [...intended.getClientRects()].some(r=>e.clientX>=Math.floor(r.left)&&e.clientX<r.right&&
      e.clientY>=Math.floor(r.top)&&e.clientY<r.bottom);
  }
  function input(e){
    if(!e.isTrusted)return;
    if(e.key==='Escape'){set('paused');explainPause('직접 중단','escape');return;}
    if(e.target===host||e.composedPath().some(n=>n.hasAttribute?.('data-neis-control')))return;
    if(e.type==='keydown'&&['Shift','Control','Alt','Meta'].includes(e.key))return;
    // Clicking a label's child dispatches a second trusted click to its input.
    // Edge forwards the same click timestamp and coordinates. A separate real
    // pointerdown, key or paste must still yield immediately.
    if(intended&&state==='busy'&&activation?.target===e.target){
      if(e.type==='click'&&!activation.clicked&&activation.at===e.timeStamp&&
          activation.x===e.clientX&&activation.y===e.clientY){
        activation.clicked=true;
        return;
      }
      if(e.type==='input'&&activation.clicked){activation=null;return;}
    }
    if(intended && (e.composedPath().includes(intended)||onMarkedText(e)) && e.type!=='paste' && (e.type!=='keydown'||e.key==='Delete')){
      if(state==='busy'&&e.type==='click'){
        approvedClick=true;
        const target=intended.closest('label')?.control;
        activation=target&&target!==e.target?{target,at:e.timeStamp,x:e.clientX,y:e.clientY}:null;
      }
      if(state!=='busy'){e.preventDefault();e.stopImmediatePropagation();}
      return;
    }
    // Focusing the window or clicking static text is not a handoff.
    if(['pointerdown','mousedown','click'].includes(e.type)&&e.button===0){
      // A delegated listener on the whole document does not make the background a button.
      const active=e.composedPath().some(n=>{
        if(n.nodeType!==1||n===n.ownerDocument.body||n===n.ownerDocument.documentElement)return false;
        return n.matches(actionable)||typeof n.onclick==='function'||n.ownerDocument.defaultView?.getComputedStyle(n).cursor==='pointer';
      });
      if(!active)return;
    }
    recycling=false;
    if(['input','beforeinput','paste'].includes(e.type))userEdited=true;
    if(state!=='paused'){
      set('paused');
      explainPause('화면 조작 감지',e.type);
    }
  }
  for(const type of events)
    window.addEventListener(type,input,{capture:true,passive:false});
  Object.defineProperty(window,key,{value:(op,node)=>{
    if(op==='recycle'||op==='retire'||op==='expire'){
      const visible=selector=>[...document.querySelectorAll(selector)].some(n=>n.getClientRects().length&&n.checkVisibility({visibilityProperty:true,opacityProperty:true}));
      if(state!=='idle'||(task&&op!=='expire')||userEdited)return 'unavailable';
      if(document.querySelector('dialog[open]')||visible('[role=dialog],[role=alertdialog]'))return 'dialog';
      if(visible('[aria-busy=true],.cl-loadmask'))return 'loading';
      if(op==='expire')setTask(false);
      recycling=op==='recycle';
    }
    if(op==='portalReload'){
      if(state!=='busy'||task||userEdited||location.href.split('#')[0]!=='https://gwe.eduptl.kr/bpm_man_mn00_001.do')return 'unavailable';
      recycling=true;
      set('idle');
      return 'idle';
    }
    if(op==='input')input(node);
    if(op==='startTask')setTask(true);
    if(op==='finishTask')setTask(false);
    if(op==='pause'){set('paused');explainPause('일시정지','pause');}
    if(op==='attention'&&state==='idle'){
      set('paused');
      explainPause('확인 필요','attention');
    }
    if(op==='resume'&&state==='paused')set('idle');
    if(state==='busy'&&(op==='begin'||(op==='mark'&&intended)))return 'occupied';
    if(op==='begin'&&state==='idle')set('busy');
    if(op==='end'&&state==='busy')set('idle');
    if(op==='mark'&&state==='busy')intended=node;
    if(op==='clear'){intended=null;approvedClick=false;activation=null;}
    return state;
  }});
}

async function installTakeover(page){
  if(installed.has(page))return installed.get(page).api;
  // Reserve before the first await, including calls from reloaded service modules.
  if(installing.has(page))return installing.get(page);
  const pending=attachGuard(page);
  installing.set(page,pending);
  try{return await pending;}finally{installing.delete(page);}
}

async function attachGuard(page){
  const key='__takeover_'+randomUUID();
  const origin=new URL(page.url()).origin;
  await page.addInitScript(mount,{key,origin,initial:'paused'});
  await page.evaluate(mount,{key,origin,initial:'idle'});
  if(page.frames)await Promise.all(page.frames().filter(f=>f!==page.mainFrame()&&URL.canParse(f.url())&&new URL(f.url()).origin===origin)
    .map(f=>f.evaluate(mount,{key,origin,initial:'idle'}).catch(()=>{})));
  const command=async op=>page.evaluate(({key,op})=>window[key]?.(op)??'paused',{key,op}).catch(()=>'paused');
  const requireBusy=async op=>{
    const state=await command(op);
    if(state==='occupied')busy();
    if(state!=='busy')manual();
  };
  const reason=()=>page.locator('[data-neis-control] .dock').evaluateAll(nodes=>nodes.map(n=>n.dataset.reason).filter(Boolean)[0]??null);
  const api={
    portalReload:()=>command('portalReload'),prepareReuse:()=>command('recycle'),canRetire:()=>command('retire'),expireRead:()=>command('expire'),
    startTask:()=>command('startTask'),finishTask:()=>command('finishTask'),
    state:()=>command('state'),reason,attention:()=>command('attention'),begin:()=>requireBusy('begin'),beforeStep:()=>requireBusy('state'),
    end:()=>command('end'),pause:()=>command('pause'),resume:()=>command('resume')
  };
  installed.set(page,{key,api,command});
  return api;
}

async function withTarget(page,target,action){
  if(installing.has(page))await installing.get(page);
  const guard=installed.get(page);
  if(!guard)return action();
  const {key,api,command}=guard;
  const startURL=page.url();
  const marked=await target.evaluate((node,key)=>window[key]?.('mark',node),key,{timeout:4000});
  if(marked==='occupied')busy();
  if(marked!=='busy')manual();
  try{
    const result=await action();
    if(await command('state')==='idle'&&page.url()!==startURL){
      throw Object.assign(new Error('VIEW_CHANGED'),{safeCode:'VIEW_CHANGED'});
    }
    await api.beforeStep();
    return result;
  }finally{await command('clear');}
}
module.exports={installTakeover,withTarget};
