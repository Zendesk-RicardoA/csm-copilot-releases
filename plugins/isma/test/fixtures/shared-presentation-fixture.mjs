import {createHash} from 'node:crypto';
import {readApprovedDesign} from '../../shared-presentations/src/design-library.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const optional=new Set(['baseline','volume_trend','speed_quality_trend','peer_comparison','supporting_metric:phase_1','supporting_metric:phase_3','maintained_explore','maintained_sla','maintained_knowledge','measurement_plan']);
export function inventedSharedInput(workflow='meeting_prep'){
  const {design}=readApprovedDesign(workflow),p={selectedRoles:design.slides.map(s=>s.role),
    fields:Object.fromEntries(design.slides.map(s=>[s.role,Object.fromEntries(s.nodes.filter(n=>n.field&&n.text&&!/_series$/.test(n.field)).map(n=>[n.field,'Plan']))]))};
  const core={schema_version:'1.0.0',contract:'AccountIntelligenceCoreV1',brief_state:'partial',account:{identity_state:'authoritative',display_name:'Example Outdoors'},
    source_gaps:['Commercial entitlements are not established in this invented fixture.'],source_states:{account:'checked'},call_specific_context:{state:'requires_selected_call',fields:['goals','commitments']},
    sections:Object.fromEntries(['account_header','cta_context','company_profile','commercial_footprint','product_footprint','adoption_gaps','team_and_setup','tech_stack','support_operations','recent_conversations'].map(k=>[k,{state:'checked',facts:{}}]))};
  core.sections.recent_conversations.facts={recent_calls:[{call_at:'2026-10-29',title:'Invented support discussion',key_points:['Investigate the busiest request types.'],next_steps:['Proposed: compare a sample.']}]};
  core.sections.support_operations.facts={metric_table:[]};
  const receipt={account_ref_digest:hash('invented exact account'),content_digest:hash(core)};
  const result={status:'partial',account_brief:core,account_intelligence_receipt:receipt};
  const fields=Object.fromEntries(Object.entries(p.fields).map(([role,values])=>[role,optional.has(role)?null:Object.fromEntries(Object.keys(values).map(key=>[key,key==='cover_title'?core.account.display_name:/number$/.test(key)?'1':'Plan']))]));
  return {result,input:{workflow,account_ref:receipt.account_ref_digest,source_digest:receipt.content_digest,fields,
    selected_roles:p.selectedRoles.filter(r=>!optional.has(r)),additional_supporting_slides:[],card_count:3,
    library_slide_decisions:['maintained_explore','maintained_sla','maintained_knowledge'].map((role,index)=>({role,phase:index+1,include:false,reason:'This invented evidence does not establish a need for this product explanation.',source_refs:['account:'+receipt.content_digest]})),
    recommendations:[{text:'Plan',status:'proposed',source_refs:['account:'+receipt.content_digest],slide_fields:[{role:workflow==='meeting_prep'?'what_was_heard':'focus',field:Object.keys(fields[workflow==='meeting_prep'?'what_was_heard':'focus'])[0]}]}]}};
}
