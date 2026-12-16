'use strict';
function track(page,root,runId){
  const updates=[];
  const history=require('./navigation-history.cjs');
  async function initialize(){
    if(typeof page?.evaluate!=='function'||history.readNavigation({root}).surveyed)return;
    if(page.waitForFunction)await page.waitForFunction(()=>
      [...document.querySelectorAll('a[data-itemid]')].some(n=>n.getClientRects().length) &&
      ![...document.querySelectorAll('.cl-loadmask.cl-overlay,[aria-busy=true]')].some(n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible'),
      null,{timeout:3000}).catch(()=>{});
    const event=await history.observeNavigation(page,{root,runId,initial:true});
    updates.push({scope:event.scope,initialMenuCount:event.count??0,error:event.error});
  }
  return {initialize,updates};
}
module.exports={track};
