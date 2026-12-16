'use strict';
const path=require('node:path');
const {createHash}=require('node:crypto');
const {locationFor,persist,lookupRoute,readHints}=require('./navigation-history.cjs');

// Hints describe controls, not actions to replay. Unknown labels and arbitrary
// free text never enter the file, even if a successful read returned them.
const words=new Set(('기간 신청기간 조회기간 작성일 일자 날짜 시작 종료 시작일 종료일 시작일자 종료일자 시작시간 종료시간 시간 시 분 '+
  '년도 연도 학년도 년월 연월 학기 계열 학년 학과 반 교과 과목 과목명 시험 고사 평가 영역 구분 종류 분류 대분류 소분류 '+
  '제목 검색어 검색 조건 상태 처리상태 결재상태 전체 선택 포함 여부 장소 목적 사유 또는 용무 내용 비고 근무상황소분류').split(' '));
const roles={read:['textbox','searchbox','combobox','spinbutton','checkbox','radio',undefined],
  digits:['textbox','spinbutton'],fill:['textbox','searchbox','spinbutton'],select:['combobox'],check:['checkbox','radio']};
const panelWords=new Set([...words,...'계열/학년/학과 산출기준 마감여부 산출여부 산출함 반영비율 산출대상자 처리여부 저장여부 승인여부 제출여부 조회 검색 저장 마감 확인 처리 결과 건수 인원 합계'.split(' ')]);
const isRead=s=>s.op==='read'||s.op==='inspect';
function panelValues({contains},d){
  if(!d||d.truncated!==false||d.missing?.length!==0||d.ambiguous?.length!==0)return;
  const values=contains.map(label=>{
    const v=d.values?.[label],b=d.buttons?.[label]?.disabled;
    if(typeof b==='boolean'&&v===undefined)return {disabled:b};
    if(b===undefined&&typeof v==='string'&&v.trim())return v;
  });
  if(values.every(v=>v!==undefined))return values;
}
function hints(steps,results){
  const fields=new Map();
  for(const [i,step] of steps.entries()){
    if(step?.op==='inspect'&&step.details===true&&!step.row&&step.within?.role==='tabpanel'){
      const {contains,within:{name}}=step;
      if(typeof name!=='string'||!name.startsWith('선택됨, ')||!Array.isArray(contains)||
        !contains.length||contains.length>8||new Set(contains).size!==contains.length||
        !contains.every(s=>typeof s==='string'&&s.length<=32&&panelWords.has(s.replace(/ /g,'')))||
        (results&&!panelValues(step,results[i]?.details)))continue;
      fields.set('inspect|'+name+'|'+contains.join('|'),{op:'inspect',details:true,within:{role:'tabpanel',name},contains});
      continue;
    }
    if(!step||step.row||typeof step.name!=='string'||!Object.hasOwn(roles,step.op))continue;
    const {op,role}=step;
    // A modal's fields are absent once the application has closed.
    if(op==='read'&&step.within&&step.within.role!=='tabpanel')continue;
    const name=step.name.split(',',1)[0].trim();
    if(!roles[op].includes(role)||name.length>32||!name.split(/[ /]/).every(s=>words.has(s)))continue;
    fields.set(op+'|'+name,{op,name,...(role?{role}:{})});
  }
  return [...fields.values()].slice(-24);
}
function form(options,save){
  try{
    const topic=options.topic?.trim();
    if(!topic||topic.length>64||topic==='_default')return [];
    const {file,key}=locationFor(options);
    const id=createHash('sha256').update(JSON.stringify([key,topic.normalize('NFC')])).digest('hex');
    const target=path.join(path.dirname(file),'forms',id+'.json');
    // Only a menu already verified in this user's route may name a remembered tab.
    let selected;
    const scoped=steps=>hints(steps).filter(s=>s.op!=='inspect'||s.within.name===(selected??=
      '선택됨, '+(lookupRoute(options).at(-1)?.name.replace(/ *[0-5]단계(?: 메뉴항목)?$/,'')||'')));
    if(!save)return scoped(readHints(target,[]));
    let fields=scoped(options.steps);
    if(!fields.length)return [];
    const previous=readHints(target,[],true);
    if(!Array.isArray(previous))return [];
    // A verified edit need not revisit the list, and vice versa.
    const readOnly=fields.every(isRead);
    if(readOnly||!fields.some(isRead))
      fields=hints([...scoped(previous).filter(s=>isRead(s)!==readOnly),...fields]);
    if(JSON.stringify(fields)!==JSON.stringify(previous))persist(target,fields);
    return fields;
  }catch{return [];}
}
module.exports={hints,isRead,panelValues,loadForm:options=>form(options,false),saveForm:options=>form(options,true)};
