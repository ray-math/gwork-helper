'use strict';
function panelDetails(panel,{wanted,protectedSource,button}){
  function read(refs){
    if(panel.querySelector('input[type=password],input[type=file],[autocomplete=one-time-code]'))return null;
    const visible=n=>!!n.getClientRects().length&&n.checkVisibility({opacityProperty:true,visibilityProperty:true});
    if(wanted&&(panel.closest('[aria-busy=true]')||[...panel.querySelectorAll('[aria-busy=true],.cl-loadmask')].some(visible)))return {error:'ACTION_NOT_READY'};
    const exclude='[hidden],[aria-hidden=true],[data-neis-control],input,select,textarea,[role=grid],[role=table],table,[role=dialog],[role=combobox],[role=textbox],[contenteditable=true]';
    const control='button,a,[role=link],[role=button]';
    const buttons=[],lines=[],nodes=[];
    for(const n of panel.querySelectorAll(control)){
      if(n.closest(exclude)||!visible(n))continue;
      const label=(n.innerText||n.getAttribute('aria-label')||'').trim();
      if(!label||(!wanted&&label.length>90))continue;
      const disabled=!!n.closest(':disabled,[aria-disabled=true],.cl-disabled,[inert]')||getComputedStyle(n).pointerEvents==='none';
      // NEIS often renders one button with a nested caption link.
      if(wanted&&n.matches('a.cl-text-wrapper:not([href]):not([onclick])')&&
        n.parentElement.matches('[role=button],button')&&n.parentElement.innerText.trim()===label)continue;
      if(wanted||!buttons.some(x=>x.label===label&&x.disabled===disabled))buttons.push({label,disabled,...(label==='조회'&&n.title?{description:n.title.slice(0,180)}:{})});
    }
    const walker=document.createTreeWalker(panel,NodeFilter.SHOW_TEXT);
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      const el=n.parentElement,v=n.textContent.trim();
      if(!v||!el||el.closest(exclude+',button,a,[role=button],[role=link],script,style')||!visible(el))continue;
      lines.push(v);
      if(wanted)nodes.push(n);
    }
    if(wanted){
      const norm=s=>s.normalize('NFKC').replace(/[\s\u200b-\u200f\ufeff]/g,'');
      if(new RegExp(protectedSource,'i').test(norm(lines.join(' '))))return null;
      const result={values:{},buttons:{},missing:[],ambiguous:[],truncated:false};
      const labels=wanted.map(norm),keys=lines.map(norm);
      const combos=[...panel.querySelectorAll('[role=combobox][aria-label]')].filter(n=>
        visible(n)&&!n.closest('[hidden],[aria-hidden=true],[role=grid],table,[role=dialog]'))
        .map(n=>n.getAttribute('aria-label').match(/^([^,]+),\s*(.*)$/)).filter(Boolean);
      for(const name of wanted){
        const key=norm(name),i=keys.indexOf(key),matches=buttons.filter(b=>norm(b.label)===key);
        const fields=combos.filter(m=>norm(m[1])===key);
        if(fields.length){
          if(fields.length!==1||matches.length||keys.lastIndexOf(key)!==i)result.ambiguous.push(name);
          else if(!fields[0][2].trim())result.missing.push(name);
          else if(fields[0][2].length>500){result.truncated=true;result.missing.push(name);}
          else if(new RegExp(protectedSource,'i').test(norm(fields[0][2])))return null;
          else result.values[name]=fields[0][2].trim();
          continue;
        }
        if(matches.length>1||(i>=0&&(matches.length||keys.lastIndexOf(key)!==i))){
          result.ambiguous.push(name);continue;
        }
        if(matches.length){result.buttons[name]={disabled:matches[0].disabled};continue;}
        if(i<0||!nodes[i+1]){result.missing.push(name);continue;}
        // Only a neighbouring value in the same group counts. Never
        // jump over empty cells, unrelated controls or another label.
        let el=nodes[i].parentElement;
        while(el!==panel&&!el.nextElementSibling&&el.parentElement!==panel&&
          norm(el.parentElement.innerText||'')===key)el=el.parentElement;
        const cell=el===panel?null:el.nextElementSibling;
        if(cell&&el.matches('.cl-output.cl-first-column')&&cell.matches('.cl-control:not(.cl-first-column)')&&
          !cell.innerText.trim()&&!cell.querySelector('input,textarea,select,[contenteditable=true]')){
          result.missing.push(name);continue;
        }
        if(!cell||cell.matches('.cl-first-column')||!cell.contains(nodes[i+1])||cell.querySelector(exclude+','+control)||
          (nodes[i+2]&&cell.contains(nodes[i+2]))||labels.includes(keys[i+1])||
          cell.matches('label,dt,h1,h2,h3,[role=heading]')){
          result.ambiguous.push(name);continue;
        }
        if(lines[i+1].length>500){result.truncated=true;result.missing.push(name);continue;}
        if(refs)refs.push(nodes[i+1],lines[i+1]);
        result.values[name]=lines[i+1];
      }
      return result;
    }
    return {lines:lines.slice(0,120).map(v=>v.slice(0,500)),buttons:buttons.slice(0,80),truncated:lines.length>120||lines.some(v=>v.length>500)||buttons.length>80};
  }
  if(!button)return read();

  // A click is proven by changed/replaced requested value nodes in this
  // selected panel. Other labels, button states and HTTP traffic cannot attest it.
  let initial,last,started,since;
  const same=(a,b)=>a?.length===b.length&&b.every((item,i)=>item===a[i]);
  function start(e){
    if(!e.isTrusted||!panel.contains(button)||!e.composedPath().includes(button))return;
    const refs=[],snapshot=read(refs);
    if(snapshot&&!snapshot.error){initial=refs;started=performance.now();}
    window.removeEventListener('click',start,true);
  }
  window.addEventListener('click',start,true);
  return {
    stop:()=>window.removeEventListener('click',start,true),
    ready(current){
      if(panel!==current||!initial)return false;
      const refs=[],details=read(refs);
      if(!details||details.error||details.missing.length||details.ambiguous.length||details.truncated||
        !refs.length||same(initial,refs)){last=undefined;return false;}
      refs.push(JSON.stringify(details.buttons));
      if(!same(last,refs)){last=refs;since=performance.now();return false;}
      if(performance.now()-since<100)return false;
      // Only advisory metadata. Never send URLs, headers or response bodies.
      const seen=performance.getEntriesByType('resource').filter(r=>
        r.startTime>=started&&r.responseEnd<=since&&['fetch','xmlhttprequest'].includes(r.initiatorType)&&
        r.contentType==='application/json'&&r.name.startsWith(location.origin+'/')&&r.responseStatus);
      const observedJson=seen.length===1?{status:seen[0].responseStatus,ms:Math.round(seen[0].duration)}:null;
      return {details,observedJson};
    }
  };
}

module.exports={panelDetails};
