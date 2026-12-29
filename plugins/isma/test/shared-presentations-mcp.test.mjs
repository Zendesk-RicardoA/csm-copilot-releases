import test from 'node:test';
import assert from 'node:assert/strict';
import {startMultiRecipientHost,hash} from './fixtures/outreach-multi-recipient-host.mjs';
const optional=new Set(['baseline','volume_trend','speed_quality_trend','peer_comparison','supporting_metric:phase_1','supporting_metric:phase_3','maintained_explore','maintained_sla','maintained_knowledge','measurement_plan']);
async function brief(s){
  await s.rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{}});
  await s.call('beta_set_account_access_mode',{mode:'manager_account_search'});
  let selected=await s.call('beta_search_manager_accounts',{query:'Invented'});
  for(let i=0;selected.status==='in_progress'&&i<30;i++)selected=await s.call('beta_continue_manager_account_search',{manager_search_ref:selected.manager_search_ref,wait_seconds:0});
  assert.equal(selected.status,'ready',JSON.stringify(selected));
  let result=await s.call('beta_start_meeting_prep_account_brief',{manager_account_selection_ref:selected.accounts[0].manager_account_selection_ref});
  for(let i=0;result.status==='in_progress'&&i<30;i++){result=await s.call('beta_continue_meeting_prep_account_brief',{account_brief_ref:result.account_brief_ref,wait_seconds:0});await new Promise(r=>setTimeout(r,10));}
  assert.ok(['partial','ready'].includes(result.status),JSON.stringify(result));
  return result;
}
test('ISMA native controls reuse the verified account brief and expose a local shared review without a personal master',async t=>{
  const s=startMultiRecipientHost(null,{managerEnabled:true,sharedPresentationPilot:true,localSourceValidation:true,identitySubject:hash('zdp-global:manager@example.invalid'),loader:'./isma-manager-loader.mjs'});t.after(()=>{s.stop();s.cleanup();});
  const current=await brief(s),count=s.queryCount();
  const listed=await s.rpc('tools/list');
  assert.equal(listed.result.tools.filter(t=>/shared_presentation/.test(t.name)).length,10);
  for(const workflow of ['meeting_prep','renewal_brief']){
    const requirements=await s.call('beta_get_shared_presentation_requirements',{account_brief_ref:current.account_brief_ref,workflow});
    assert.equal(requirements.isError,false,JSON.stringify(requirements));
    const displayLabel='Example account review';
    const fields=Object.fromEntries(requirements.fields.map(s=>[s.role,optional.has(s.role)?null:Object.fromEntries(s.fields.map(key=>[key,key==='cover_title'?displayLabel:/number$/.test(key)?'1':'Plan']))]));
    const result=await s.call('beta_start_shared_presentation_review',{account_brief_ref:current.account_brief_ref,workflow,account_ref:requirements.account_ref,source_digest:requirements.source_digest,
      fields,account_display_label:displayLabel,metric_reviews:[],selected_roles:requirements.fields.filter(s=>!optional.has(s.role)).map(s=>s.role),additional_supporting_slides:[],card_count:1,
      library_slide_decisions:requirements.maintained_slide_options.map(option=>({role:option.role,phase:option.default_phase,include:false,reason:'This invented account evidence does not establish relevance for this product explanation.',source_refs:['account:'+requirements.source_digest]})),
      recommendations:[{text:'Plan',status:'proposed',source_refs:['account:'+requirements.source_digest],slide_fields:[{role:workflow==='meeting_prep'?'what_was_heard':'focus',field:Object.keys(fields[workflow==='meeting_prep'?'what_was_heard':'focus'])[0]}]}]});
    assert.equal(result.isError,false,JSON.stringify(result));assert.match(result.local_review_url,/^http:\/\/127\.0\.0\.1:\d+\/open\//);
    const state=await s.call('beta_shared_presentation_status',{review_ref:result.review_ref});assert.equal(state.state,'in_review');
    const denied=await s.call('beta_claim_shared_presentation_draft',{review_ref:result.review_ref,content_digest:state.contentDigest,private_folder_id:'invented-private-folder'});
    assert.equal(denied.code,'PRIVATE_DRAFT_AUTHORIZATION_REQUIRED');
  }
  assert.equal(s.queryCount(),count);
  let email=await s.call('beta_start_shared_presentation_email_context',{account_brief_ref:current.account_brief_ref});
  for(let i=0;email.status==='contact_scope_in_progress'&&i<40;i++){
    email=await s.call('beta_continue_shared_presentation_email_context',{email_context_ref:email.email_context_ref,wait_seconds:0});
    await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(email.status,'gmail_search_required',JSON.stringify(email));
  assert.match(email.native_request.arguments.query,/newer_than:180d$/);
  const beforeMetadata=s.queryCount();
  email=await s.call('beta_accept_shared_presentation_email_result',{email_context_ref:email.email_context_ref,source_status:'ok',search_result:{message_ids:[]}});
  assert.equal(email.source_state,'checked');
  const enriched=await s.call('beta_get_shared_presentation_requirements',{account_brief_ref:current.account_brief_ref,workflow:'meeting_prep'});
  assert.notEqual(enriched.source_digest,current.account_intelligence_receipt.content_digest);
  assert.match(enriched.source_gaps.join(' '),/no matching messages/);
  assert.equal(s.queryCount(),beforeMetadata);
  const invalid=await s.call('beta_get_shared_presentation_requirements',{account_brief_ref:current.account_brief_ref,account_name:'Unverified other account'});
  assert.equal(invalid.code,'INVALID_INPUT');
});

test('ordinary approved packages do not silently enable the new local presentation pilot',async t=>{
  const s=startMultiRecipientHost(null,{managerEnabled:true,localSourceValidation:true,identitySubject:hash('zdp-global:manager@example.invalid'),loader:'./isma-manager-loader.mjs'});t.after(()=>{s.stop();s.cleanup();});
  const current=await brief(s);
  const denied=await s.call('beta_shared_presentation_status',{review_ref:'not-an-active-review'});
  assert.equal(denied.code,'SHARED_PRESENTATION_PILOT_NOT_ENABLED');
  const requirements=await s.call('beta_get_shared_presentation_requirements',{account_brief_ref:current.account_brief_ref,workflow:'renewal_brief'});
  assert.equal(requirements.isError,false);
});
