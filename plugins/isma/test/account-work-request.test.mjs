import test from 'node:test';
import assert from 'node:assert/strict';
import { renewalPreparationChoice as choice } from '../mcp/renewal-conversation-brief.mjs';
import { readRequestedCta } from '../mcp/account-work-request.mjs';
import { startMultiRecipientHost, hash } from './fixtures/outreach-multi-recipient-host.mjs';
import { accountId, accountName, sourceUser } from './fixtures/meeting-prep-named-account-loader.mjs';

const renewal = { priority: 'P1', cta_title: 'P1: Non-Monthly Renewal', cta_status: 'New', cta_status_is_open:true };
test('any verified open renewal can trigger an offer, regardless of dates', () => {
  for (const date of ['2099-12-31','2020-03-01',null]) {
    assert.equal(choice({...renewal,cta_due_at:date}).choice_required,true);
  }
  assert.equal(choice({...renewal,priority:null,cta_title:'Renewal'}).applies,true);
  for (const item of [null,{...renewal,cta_status_is_open:false},{...renewal,cta_status_is_open:undefined},
    {...renewal,cta_status:'Closed Lost'}, {...renewal,cta_title:'P1: Guide Adoption'},
    {...renewal,cta_title:'P1: Adoption before renewal'}]) {
    assert.equal(choice(item).applies,false);
    assert.deepEqual(choice(item,{explicitlyRequested:true}),
      {applies:true,preparation_mode:'renewal_conversation_brief',choice_required:false});
  }
});

const row = {CTA_NAME:'P1: Guide Adoption', CTA_ID:'invented-first', ACCOUNT_ID:accountId,
  ACCOUNT_NAME:accountName, CTA_STATUS:'New', CTA_STATUS_IS_OPEN:true, CTA_OWNED:true,
  CTA_CREATED_AT:'2026-03-01', CTA_DUE_AT:'2026-03-04'};
const other = {...row, CTA_NAME:'P1: Other Adoption', CTA_ID:'invented-second', CTA_OWNED:false};
const read = (rows,request={}) => readRequestedCta({session:{async query(sql) {
  assert.ok(sql.includes(accountId));
  assert.match(sql,/IS_OPEN_STATUS = TRUE/);
  assert.doesNotMatch(sql,/owned_open_ctas/);
  return rows;
}}, accountId, request});
test('account CTA choice is exact, scoped, fresh and never falls back to generic work',async()=>{
  const choices = await read([row,other]);
  assert.equal(choices.status,'cta_selection_required');
  assert.equal(choices.ctas.length,2);
  assert.doesNotMatch(JSON.stringify(choices),/invented-first|invented-second|001000000000000AAA/);
  const ref = choices.ctas[1].work_item_ref;
  const found = await read([other],{work_item_ref:ref});
  assert.equal(found.selectedCta.title,other.CTA_NAME);
  assert.match(found.selectedCta.ownership_note,/not verified as yours/i);
  assert.equal((await read([row],{work_item_ref:ref})).status,'cta_not_found');
  assert.equal((await read([row,other],{title:row.CTA_NAME})).selectedCta.title,row.CTA_NAME);
  assert.equal((await read([], {title:'Missing'})).status,'cta_not_found');
  assert.equal((await read([row],{priority:'P0'})).status,'cta_not_found');
  assert.equal((await read([row],{})).status,'selected');
  await assert.rejects(read([{...row,ACCOUNT_ID:'wrong'}]),{code:'ACCOUNT_CTA_MISMATCH'});
  await assert.rejects(read([{...row,CTA_STATUS_IS_OPEN:false}]),{code:'ACCOUNT_CTA_MISMATCH'});
  await assert.rejects(read([row,row]),{code:'ACCOUNT_CTA_AMBIGUOUS'});
  await assert.rejects(read([row],{title:'  '}),{code:'INVALID_CTA_REQUEST'});
  const more=await read(Array.from({length:26},(_,i)=>({...row,CTA_ID:'invented-'+i})));
  assert.equal(more.source_limit_reached,true);
  assert.equal(more.ctas.length,25);
});
async function hostFor(t){
  const host=startMultiRecipientHost(null,{identitySubject:hash('zdp-global:'+sourceUser),
    loader:'./meeting-prep-named-account-loader.mjs',localSourceValidation:true});
  t.after(()=>{host.stop();host.cleanup()});
  await host.rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{}});
  return host;
}
async function brief(host,request){
  const start=await host.call('beta_start_meeting_prep_account_brief',{account_name:accountName,cta_request:request});
  assert.equal(start.status,'in_progress',JSON.stringify(start));
  return host.call('beta_continue_meeting_prep_account_brief',{account_brief_ref:start.account_brief_ref,wait_seconds:2});
}
test('a named CTA leads the delivered account brief without a prior queue read',async t=>{
  const host=await hostFor(t);
  const result=await brief(host,{title:'Guide Adoption'});
  assert.ok(['ready','partial'].includes(result.status),JSON.stringify(result).slice(0,320));
  assert.equal(result.account_brief,undefined); // raw evidence stays in the server
  assert.match(result.account_brief_display.markdown,/CTA focus.*Guide Adoption/);
  assert.equal(host.calls.includes('beta_read_owned_cta_queue'),false);
  assert.ok(result.selected_cta_ref);
  const delivered=await host.rpc('tools/call',{name:result.display_delivery_request.tool,arguments:result.display_delivery_request.arguments});
  const body=delivered.result.content[0].text;
  assert.match(body,/outside.*book/i);
  assert.match(body,/CTA focus.*Guide Adoption/i);
  assert.match(body,/Guide — .*adoption/i);
  assert.equal(result.renewal_suggestion_available,false);
  assert.doesNotMatch(body,/invented-first|001000000000000AAA/);
  const missing=await brief(host,{title:'Missing'});
  assert.equal(missing.status,'cta_not_found');
  assert.equal(missing.account_brief,undefined);
});
test('coverage and escalation permit one verified account with a warning and no role change',async t=>{
  const host=await hostFor(t);
  const {case_id}=await host.call('beta_create_authorized_journey_a_case',{language:'en'});
  const args={case_id,account_name:accountName,allow_outside_book:true};
  const implicit=await host.call('beta_prepare_renewal_conversation_brief',args);
  assert.equal(implicit.code,'RENEWAL_REQUEST_REQUIRED');
  const outside=await host.call('beta_prepare_renewal_conversation_brief',{case_id,account_name:accountName,explicitly_requested:true});
  assert.equal(outside.status,'outside_book');
  const selected=await host.call('beta_register_selected_account',{...args,cta_request:{title:'Guide Adoption'}});
  assert.equal(selected.status,'selected',JSON.stringify(selected));
  assert.match(selected.scope_warning,/outside.*book/i);
  assert.equal(selected.selected_cta.title,row.CTA_NAME);
  const research=await host.call(selected.continuation_request.tool, selected.continuation_request.arguments);
  assert.equal(research.isError,false,JSON.stringify(research).slice(0,200));
  assert.match(research.scope_warning,/outside.*book/i);
  assert.equal(research.outreach_pack.sections.cta_and_urgency.title,row.CTA_NAME);
  assert.ok(research.candidate_count>0);
  assert.equal(host.calls.includes('beta_read_owned_cta_queue'),false);
  assert.equal((await host.call('beta_get_account_access_mode',{})).mode,'csm_book');
  const separate=await host.call('beta_create_authorized_journey_a_case',{language:'en'});
  const start=await host.call('beta_prepare_renewal_conversation_brief',{...args,case_id:separate.case_id,explicitly_requested:true});
  assert.equal(start.status,'collecting',JSON.stringify(start));
  assert.equal(start.selected_cta,null);
  assert.match(start.scope_warning,/outside.*book/i);
  const res=await host.rpc('tools/call',{name:'beta_continue_renewal_preparation',arguments:start.continuation_request.arguments});
  assert.match(res.result.content[0].text,/outside.*book/i);
  assert.equal(host.record(separate.case_id).renewal_conversation.approvals.length,0);
  assert.doesNotMatch(JSON.stringify([host.record(case_id),host.record(separate.case_id)]),/Invented Orchard|001000000000000AAA|Guide Adoption/);
});
