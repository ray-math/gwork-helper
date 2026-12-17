'use strict';
function validDisclosure({disclosure,nonDisclosureReasons:reasons}){
  if(!['공개','부분공개','비공개'].includes(disclosure)||!Array.isArray(reasons))return false;
  if(disclosure==='공개')return reasons.length===0;
  if(!reasons.length||reasons.length>8||new Set(reasons).size!==reasons.length)return false;
  return Array.from(reasons).every(n=>Number.isInteger(n)&&n>=1&&n<=8);
}

// Compare facts from the source, the proposed draft and the saved list separately.
// This command never edits the client or authorizes dispatch.
function review(x){
  const valid=s=>typeof s==='string'&&s.trim()===s&&!!s&&s.length<=220&&!/[\x00-\x1f]/.test(s);
  if(!x||!valid(x.title)||!['내부결재','외부시행','대외시행','별도시스템'].includes(x.route)||
    !Array.isArray(x.related)||!x.related.every(valid)||typeof x.autoSend!=='boolean')
    return {ok:false,code:'DRAFT_INPUT_INVALID'};
  const issues=[];
  const checkCard=x.taskCard!==undefined;
  const checkDisclosure=x.disclosure!==undefined||x.nonDisclosureReasons!==undefined;
  if(checkCard&&!valid(x.taskCard))issues.push('TASK_CARD_INVALID');
  const disclosureValid=checkDisclosure&&validDisclosure(x);
  if(checkDisclosure&&!disclosureValid)issues.push('DISCLOSURE_INVALID');
  const fileModes=x.attachmentDisclosure;
  if(fileModes!==undefined&&(!disclosureValid||!Array.isArray(fileModes)||fileModes.length!==x.expectedFiles?.length||
    !fileModes.every(mode=>mode==='공개'||mode==='비공개')))issues.push('ATTACHMENT_DISCLOSURE_INVALID');
  const external=['외부시행','대외시행'].includes(x.route);
  const mode=external?'대외시행':'내부결재';
  if(x.requiredRoute!==undefined&&x.requiredRoute!==(external?mode:x.route))issues.push('ROUTE_MISMATCH');
  if(x.autoSend&&x.approvalMode!=='단건')issues.push('SINGLE_APPROVAL_REQUIRED');
  let recipient='내부결재';
  if(external){
    if(!valid(x.head)||!valid(x.office)||/[()（）]/.test(x.head+x.office)){
      issues.push('RECIPIENT_UNCONFIRMED');recipient=null;
    }else recipient=x.head+'('+x.office+')';
    if(!recipient||x.directory!==recipient)issues.push('DIRECTORY_MISMATCH');
    if(x.autoSend&&x.confirmedAutoRecipient!==recipient)issues.push('AUTO_SEND_UNCONFIRMED');
  }else if(x.autoSend||x.head||x.office||x.directory)issues.push('EXTERNAL_ROUTE_CONFLICT');
  if(x.route==='별도시스템'&&!valid(x.destination))issues.push('DESTINATION_MISSING');
  if(x.duplicate!==false)issues.push('CHECK_DUPLICATE');
  const refs=x.related.map(r=>{
    const m=/^(.+)-([1-9]\d*)\((\d{4})\. ([1-9]|1[0-2])\. ([1-9]|[12]\d|3[01])\.\)$/.exec(r);
    if(!m||/0000|00기관/.test(m[1])||m[3]==='0000'||new Date(Date.UTC(+m[3],+m[4]-1,+m[5])).getUTCDate()!==+m[5])issues.push('REFERENCE_INVALID');
    return r;
  });
  if(!Array.isArray(x.issued)||x.issued.length!==refs.length||refs.some((v,i)=>v!==x.issued[i]))issues.push('CHECK_ISSUED_REFERENCE');
  if(!Array.isArray(x.expectedFiles)||!Array.isArray(x.selectedFiles)||!x.expectedFiles.every(valid)||
    !x.selectedFiles.every(valid)||new Set(x.expectedFiles).size!==x.expectedFiles.length||
    JSON.stringify(x.expectedFiles)!==JSON.stringify(x.selectedFiles))issues.push('CHECK_FILES');
  // The ODT body has no authority over dispatch. Compare values actually
  // observed after reopening, independently of the pre-save preference.
  const reopened=x.reopened;
  if(reopened!==undefined){
    if(!valid(reopened?.id)||reopened.id!==x.draftId||reopened.title!==x.title||
      reopened.folder!=='임시저장')issues.push('DRAFT_IDENTITY_UNVERIFIED');
    if(reopened?.mode!==mode||reopened?.recipient!==recipient)issues.push('SAVED_ROUTE_MISMATCH');
    if(reopened?.autoSend!==x.autoSend)issues.push('SAVED_AUTO_SEND_MISMATCH');
    if(checkCard&&reopened?.taskCard!==x.taskCard)issues.push('SAVED_TASK_CARD_MISMATCH');
    if(fileModes!==undefined&&JSON.stringify(reopened?.attachmentDisclosure)!==JSON.stringify(fileModes))
      issues.push('SAVED_ATTACHMENT_DISCLOSURE_MISMATCH');
    if(disclosureValid){
      // A set of checked grounds can be returned in a different order.
      if(!reopened||!validDisclosure(reopened)||reopened.disclosure!==x.disclosure||
        reopened.nonDisclosureReasons.length!==x.nonDisclosureReasons.length||
        x.nonDisclosureReasons.some(n=>!reopened.nonDisclosureReasons.includes(n)))
        issues.push('SAVED_DISCLOSURE_MISMATCH');
    }
  }
  const reopenedSettingsMatch=reopened===undefined?null:!issues.length;
  // The pre-save picker cannot prove which files survived a save or rewrite.
  let reopenedFilesMatch=null;
  if(reopened!==undefined){
    if(issues.includes('DRAFT_IDENTITY_UNVERIFIED')||!Array.isArray(reopened?.files))issues.push('SAVED_FILES_UNVERIFIED');
    else{
      reopenedFilesMatch=Array.isArray(x.expectedFiles)&&reopened.files.every(valid)&&
        JSON.stringify(reopened.files)===JSON.stringify(x.expectedFiles);
      if(!reopenedFilesMatch)issues.push('SAVED_FILES_MISMATCH');
    }
  }
  return {ok:true,recipient,mode,issues:[...new Set(issues)],matched:!issues.length,
    autoSendRequested:x.autoSend,reopenedSettingsMatch,reopenedFilesMatch};
}
module.exports={review};
