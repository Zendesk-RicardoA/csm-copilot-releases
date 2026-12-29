import {readFileSync} from 'node:fs';
import {readApprovedDesign} from './design-library.mjs';
import {prepareApprovedLayoutHandoff,readPresenterPortrait} from './approved-layout-handoff.mjs';
import {buildPeerComparisonSlide,RENEWAL_PEER_ROLE} from './renewal-peer-slide.mjs';

export const roleLabels={reference_divider:'Reference slides',cover:'Opening',agenda:'Conversation agenda',what_was_heard:'What we heard',baseline:'Starting point',volume_trend:'Demand over time',speed_quality_trend:'Response speed and quality',peer_comparison:'Comparison',investigation_focus:'Where to investigate',workflow_walkthrough:'Workflow walkthrough',plan_overview:'The proposed plan',
  'phase_detail:phase_1':'Phase 1','phase_detail:phase_2':'Phase 2','phase_detail:phase_3':'Phase 3','phase_detail:phase_4':'Phase 4',
  'supporting_metric:phase_1':'Phase 1 evidence','supporting_metric:phase_3':'Phase 3 evidence',maintained_explore:'Explore',maintained_sla:'Service targets',maintained_knowledge:'Knowledge',measurement_plan:'How to measure progress',next_steps:'Next actions',closing_summary:'The shared direction',resource_library:'Resources',close:'Closing',progress:'Your progress',opportunities:'Opportunities',focus:'Where to focus next'};
import {OPTIONAL_LAYOUT_ROLES,MAINTAINED_LAYOUT_PHASES,slideLayoutOptions} from './layout-policy.mjs';
const optional=new Set(OPTIONAL_LAYOUT_ROLES);
const walkthroughLabels={
  walkthrough_title:'Title',
  walkthrough_context:'Scenario',
  walkthrough_step_1_title:'Step 1 heading',
  walkthrough_step_1_body:'Step 1 action',
  walkthrough_step_2_title:'Step 2 heading',
  walkthrough_step_2_body:'Step 2 action',
  walkthrough_step_3_title:'Step 3 heading',
  walkthrough_step_3_body:'Step 3 action',
  walkthrough_outcome:'Expected outcome',
};
export function nativeEditor(proposal) {
  const {design,defaults,supportingSlides}=readApprovedDesign(proposal.workflow);
  const benchmark=proposal.renewalPeerComparison||proposal.meetingPeerBenchmark;
  const roles=design.slides.map(s=>({role:s.role,label:roleLabels[s.role],optional:optional.has(s.role),layoutVariants:slideLayoutOptions(s.role),sealedFields:MAINTAINED_LAYOUT_PHASES[s.role]?structuredClone(defaults[s.role]):undefined,fields:Object.keys(proposal.fields[s.role]||defaults[s.role]||{}).filter(key=>!proposal.cardCount||!/^card_(\d+)\./.test(key)||Number(/^card_(\d+)\./.exec(key)[1])<=proposal.cardCount).map(key=>({key,label:key.replace(/^card_(\d+)\./,'Card $1 · ').replaceAll('_',' '),
      readOnly:!!MAINTAINED_LAYOUT_PHASES[s.role]||s.role==='baseline'&&/^baseline_(?:value|period)_\d$/.test(key)||!!s.miniChart&&[...s.miniChart.values,...s.miniChart.periods].includes(key)}))}));
  const renewal=proposal.workflow==='renewal_brief';
  if(benchmark||renewal){
    const role=renewal?RENEWAL_PEER_ROLE:'peer_comparison';
    const {fields}=buildPeerComparisonSlide(benchmark,{role,locale:proposal.deckLocale});
    roles.splice(renewal?1:roles.findIndex(item=>item.role===role),renewal?0:1,{role,label:fields.benchmark_title,optional:!renewal,
      fields:Object.keys(fields).map(key=>({key,label:key.replace(/^benchmark_/,'').replaceAll('_',' '),readOnly:true}))});
  }
  return {roles,
    supportingLayouts:supportingSlides.map(slide=>({role:slide.role,label:roleLabels[slide.role],
      fields:slide.nodes.filter(node=>node.field&&node.text).map(node=>({key:node.field,label:walkthroughLabels[node.field],readOnly:false}))})),
    assets:design.slides.length,referenceRole:{role:'reference_divider',label:'Reference slides',optional:false,fields:[]}};
}
// The browser and writer use the very same compiled requests. The preview is a
// readable approximation; final native text wrapping is checked in Google Slides.
export function sceneFromPlan(plan,workflow,{inlineAssets=false}={}) {
  const kind=workflow==='meeting_prep'?'meeting':'renewal',slides=[],objects=new Map();
  for(const request of plan.requests) {
    if(request.createSlide){slides.push({id:request.createSlide.objectId,background:{},nodes:[]});continue;}
    if(request.updatePageProperties){slides.find(s=>s.id===request.updatePageProperties.objectId).background=request.updatePageProperties.pageProperties.pageBackgroundFill;continue;}
    const type=['createShape','createLine','createImage'].find(t=>request[t]);
    if(type){const r=request[type],n={id:r.objectId,kind:type.slice(6).toLowerCase(),...r.elementProperties,shapeType:r.shapeType,cornerRadiusPt:plan.cornerRadii?.[r.objectId],text:'',styles:[],paragraphs:[]};
      if(type==='createImage'){
        const asset=plan.assets.find(a=>a.objectId===r.objectId);
        if(inlineAssets){
          const bytes=asset.privatePresenter?readPresenterPortrait(asset.path,asset.sha256).bytes:readFileSync(asset.path);
          n.url='data:image/png;base64,'+bytes.toString('base64');
        }else if(!asset.privatePresenter)n.url='/design-assets/'+kind+'/'+asset.key+'.png';
      }
      objects.set(n.id,n);slides.find(s=>s.id===n.pageObjectId).nodes.push(n);continue;}
    for(const [name,value] of Object.entries(request)) {
      const n=objects.get(value.objectId);if(!n)continue;
      if(name==='insertText')n.text=value.text;
      if(name==='updateTextStyle')n.styles.push({range:value.textRange,style:value.style});
      if(name==='updateParagraphStyle')n.paragraphs.push({range:value.textRange,style:value.style});
      if(name==='updateShapeProperties')n.shape=value.shapeProperties;
      if(name==='updateLineProperties')n.line=value.lineProperties;
      if(name==='createParagraphBullets')n.bullets=true;
    }
  }
  return {width:720,height:405,slides:slides.map((s,i)=>({...s,role:plan.expected.roles[i],fieldTarget:plan.expected.fieldTargets?.[i],renderedFields:Object.fromEntries((plan.expected.renderedFields||[]).filter(field=>field.role===plan.expected.roles[i]&&field.additionalIndex===(plan.expected.fieldTargets?.[i]?.additionalIndex??-1)).map(field=>[field.field,field.text])),label:(plan.expected.renderedFields||[]).find(field=>field.role===plan.expected.roles[i]&&field.field==='benchmark_title')?.text||roleLabels[plan.expected.roles[i]]||'Supporting explanation'})),contentDigest:plan.contentDigest,expected:plan.expected};
}
export function prepareNativePreview(profile,input) {
  return sceneFromPlan(prepareApprovedLayoutHandoff(profile,input,{width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}}),input.workflow);
}
export function publicNativePlan(plan,workflow) {
  const kind=workflow==='meeting_prep'?'meeting':'renewal';
  return {...plan,requests:plan.requests.map(r=>r.createImage?{createImage:{...r.createImage,url:'/design-assets/'+kind+'/'+plan.assets.find(a=>a.objectId===r.createImage.objectId).key+'.png'}}:r),assets:plan.assets.map(({path,...asset})=>({...asset,url:'/design-assets/'+kind+'/'+asset.key+'.png'}))};
}
