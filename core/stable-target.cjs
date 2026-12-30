'use strict';
const {withTarget}=require('./takeover.cjs');

// A locator can resolve to a different element after a panel re-renders. Keep
// the marked element and the actual action on the same DOM node.
async function withStableTarget(page,locator,options,action){
  const target=await locator.elementHandle(options);
  try{
    return await withTarget(page,target,async()=>{
      try{return await action(target);}
      catch(error){
        if(!error.safeCode&&/Element is not attached to the DOM/i.test(error.message))
          throw Object.assign(new Error('VIEW_CHANGED'),{safeCode:'VIEW_CHANGED'});
        throw error;
      }
    });
  }finally{await target.dispose().catch(()=>{});}
}
module.exports={withStableTarget};
