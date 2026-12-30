'use strict';

const fail=safeCode=>{throw Object.assign(new Error(safeCode),{safeCode});};
const normalize=name=>name.normalize('NFC').trim().replace(/\s+/g,' ');
const valid=name=>typeof name==='string'&&name===normalize(name)&&
  /^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,79}$/u.test(name);

// Read only the main shell. Document frames, document rows and account data
// held outside the rendered interface are outside the comparison.
function compareInShell({origin,expectedName}){
  const unknown=reason=>({status:'unverified',reason});
  if(window!==window.top||location.origin!==origin||!location.pathname.endsWith('/main.do'))
    return unknown('mainShellUnavailable');

  const excluded='iframe,form,table,main,[role=main],[role=grid],[role=row],[role=dialog],[role=alertdialog]';
  const nodes=[...document.querySelectorAll('button,a,span,div')].filter(n=>!n.closest(excluded));
  const clean=value=>value?.normalize('NFC').trim().replace(/\s+/g,' ');
  const text=n=>!n.childElementCount&&clean(n.textContent);
  const rendered=n=>n.checkVisibility({visibilityProperty:true,opacityProperty:true,contentVisibilityAuto:true})&&
    !n.closest('[aria-hidden=true], [inert]');
  const exposed=n=>{
    if(!rendered(n))return false;
    const box=n.getBoundingClientRect();
    const x=box.left+box.width/2,y=box.top+box.height/2;
    return box.width>0&&box.height>0&&x>0&&y>0&&x<innerWidth&&y<innerHeight&&
      n.contains(document.elementFromPoint(x,y));
  };
  const control=(label)=>[...new Set(nodes.filter(n=>(text(n)===label||clean(n.getAttribute('aria-label'))===label)&&exposed(n))
    .map(n=>n.closest('button,a,[role=button]')).filter(n=>n&&exposed(n)))];
  const logout=control('로그아웃');
  const menu=control('업무메뉴');
  if(logout.length!==1||menu.length!==1)return unknown('shellControlsUnverified');

  const banner=logout[0].closest('header,[role=banner]');
  const logoutBox=logout[0].getBoundingClientRect(), menuBox=menu[0].getBoundingClientRect();
  if(logoutBox.top>120||menuBox.top>120)return unknown('shellControlsUnverified');
  const inHeader=n=>{
    if(banner)return banner.contains(n);
    const box=n.getBoundingClientRect();
    // Nexacro can expose the two controls without a semantic banner. The
    // fallback requires the greeting to sit in the same top row as logout.
    return box.top<logoutBox.bottom&&box.bottom>logoutBox.top&&box.top<120&&
      Math.max(box.left-logoutBox.right,logoutBox.left-box.right,0)<=240;
  };
  // Nexacro leaves an example in aria-label even when the painted text is current.
  const user='.Static.sta_TF_UserName';
  const greeting=n=>n.matches(user)?clean(n.innerText):n.parentElement?.closest(user)?'':text(n);
  const belowLogout=n=>{
    const b=n.getBoundingClientRect();
    return !banner&&n.matches(user)&&b.top>=logoutBox.top&&b.bottom<=menuBox.top&&Math.abs(b.left-logoutBox.left)<=240;
  };
  const greetings=nodes.filter(n=>/^[\p{L}\p{M}*.·●○•\s'-]{2,82}님$/u.test(greeting(n)||'')&&(inHeader(n)||belowLogout(n)));
  const visible=greetings.filter(exposed);
  if(visible.length!==1)return unknown(visible.length?'ambiguousGreeting':greetings.length?'greetingNotExposed':'greetingUnavailable');
  const displayedName=greeting(visible[0]).slice(0,-1).trim();
  if(/[*·●○•]/.test(displayedName))return unknown('maskedGreeting');
  // A conventional example may also be someone's real name. The greeting
  // alone cannot establish which it is.
  if(/^(홍길동|테스트|사용자)$/.test(displayedName))return unknown('exampleLikeGreeting');
  return {status:displayedName===expectedName?'matched':'mismatch',source:'renderedShellGreeting'};
}

async function inspect(page,origin,expectedName){
  try{return await page.evaluate(compareInShell,{origin,expectedName});}
  catch{return {status:'unverified',reason:'mainShellUnavailable'};}
}

async function verify(page,origin,expectedName){
  const {status}=await inspect(page,origin,expectedName);
  if(status!=='matched')fail(status==='mismatch'?'EDUFINE_ACCOUNT_MISMATCH':'EDUFINE_ACCOUNT_UNVERIFIED');
}

module.exports={valid,inspect,verify};
