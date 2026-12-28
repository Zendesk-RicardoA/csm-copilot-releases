import test from 'node:test';
import assert from 'node:assert/strict';
import {SharedPresentationEmailContexts} from '../mcp/shared-presentation-email-context.mjs';
import {inventedSharedInput} from './fixtures/shared-presentation-fixture.mjs';
import {verifiedResearch,buildVerifiedIsmaProposal} from '../shared-presentations/src/verified-isma-proposal.mjs';
const tick=()=>new Promise(r=>setImmediate(r));
async function setup(){
  let now=1_800_000_000_000,brief=inventedSharedInput().result,reads=0;
  const broker=new SharedPresentationEmailContexts({now:()=>now,readBrief:()=>brief,readScope:async()=>{
    reads++;return {addresses:['person@example.invalid'],request:{query:'(from:person@example.invalid OR to:person@example.invalid) -in:spam -in:trash'},gaps:[]};
  }});
  const scope={ownerRef:'invented-owner',briefRef:'invented-brief'},started=broker.start(scope);await tick();
  return {broker,scope,ref:started.email_context_ref,brief,reads:()=>reads,
    replaceBrief:v=>{brief=v;},advance:ms=>{now+=ms;}};
}
const message=(id='invented-message',from='Named Person <person@example.invalid>')=>({message_id:id,source_status:'ok',result:{id,internal_date:'1790000000000',snippet:'Please review the proposed support priorities.',
  payload:{headers:[{name:'From',value:from},{name:'To',value:'owner@example.invalid'},{name:'Subject',value:'Invented priorities'}],body:null}}});
const search=(s,ids=['invented-message'],extra={})=>s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,sourceStatus:'ok',searchResult:{message_ids:ids,...extra}});
test('native contact scope creates one same-account metadata read and binds previews without changing the account receipt',async()=>{
  const s=await setup(),request=s.broker.poll({ownerRef:s.scope.ownerRef,ref:s.ref});
  assert.match(request.native_request.arguments.query,/newer_than:180d$/);
  assert.equal(request.native_request.arguments.max_results,25);
  s.broker.start(s.scope);assert.equal(s.reads(),1);
  assert.equal(search(s).native_requests[0].arguments.format,'metadata');
  const ready=s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message()]});
  assert.equal(ready.source_state,'checked');assert.equal(ready.message_count,1);
  const enriched={...s.brief,shared_email_context:s.broker.result(s.scope)},source=verifiedResearch(enriched);
  assert.notEqual(source.sourceDigest,s.brief.account_intelligence_receipt.content_digest);
  assert.deepEqual(enriched.account_intelligence_receipt,s.brief.account_intelligence_receipt);
  assert.ok(source.interactions.some(i=>i.kind==='Email preview'&&i.details.subject==='Invented priorities'));
  const fixture=inventedSharedInput();fixture.input.source_digest=source.sourceDigest;
  fixture.input.recommendations[0].source_refs=['account:'+source.sourceDigest,source.interactions.at(-1).sourceRef];
  assert.ok(buildVerifiedIsmaProposal(enriched,fixture.input).evidence.some(e=>e.source==='Email preview'));
  const bad=structuredClone(enriched);bad.shared_email_context.account_ref_digest='0'.repeat(64);
  assert.throws(()=>verifiedResearch(bad),e=>e.code==='SHARED_EMAIL_EVIDENCE_MISMATCH');
});
test('email references reject other owners, expired or replaced account evidence',async()=>{
  const s=await setup();
  assert.throws(()=>s.broker.poll({ownerRef:'other-owner',ref:s.ref}),e=>e.code==='SHARED_EMAIL_CONTEXT_UNAVAILABLE');
  s.advance(15*60_000+1);assert.throws(()=>s.broker.poll({ownerRef:s.scope.ownerRef,ref:s.ref}),e=>e.code==='SHARED_EMAIL_CONTEXT_UNAVAILABLE');
  const fresh=await setup();fresh.replaceBrief({...fresh.brief,account_intelligence_receipt:{...fresh.brief.account_intelligence_receipt,content_digest:'0'.repeat(64)}});
  assert.throws(()=>fresh.broker.poll({ownerRef:fresh.scope.ownerRef,ref:fresh.ref}),e=>e.code==='SHARED_ACCOUNT_EVIDENCE_REQUIRED');
});
test('zero results, unavailable reads and source caps remain distinct',async()=>{
  const zero=await setup();assert.equal(search(zero,[]).source_state,'checked');assert.equal(zero.broker.result(zero.scope).messages.length,0);
  const failed=await setup();const result=failed.broker.accept({ownerRef:failed.scope.ownerRef,ref:failed.ref,sourceStatus:'timed_out'});
  assert.equal(result.source_state,'timed_out');assert.match(result.source_gaps.join(' '),/did not complete/);
  const capped=await setup();search(capped,['invented-message'],{next_page_token:'invented-more'});
  capped.broker.accept({ownerRef:capped.scope.ownerRef,ref:capped.ref,messages:[message()]});
  assert.match(capped.broker.result(capped.scope).gaps.join(' '),/capped at 25/);
});
test('metadata-only enforcement and atomic retry reject bodies, duplicate IDs and unrelated messages',async()=>{
  const s=await setup();search(s,['invented-message','second-message']);
  const body=message('second-message');body.result.payload.parts=[{parts:[{body:{data:'invented-body'}}]}];
  assert.throws(()=>s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message(),body]}),e=>e.code==='GMAIL_METADATA_ONLY_REQUIRED');
  assert.equal(s.broker.poll({ownerRef:s.scope.ownerRef,ref:s.ref}).native_requests.length,2);
  assert.throws(()=>s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message('not-requested')]}),e=>e.code==='GMAIL_METADATA_ID_MISMATCH');
  const badDate=message('second-message');badDate.result.internal_date='1e100';
  const result=s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message(),badDate]});
  assert.equal(result.message_count,2);assert.equal(s.broker.result(s.scope).messages[1].date,null);
  assert.throws(()=>s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message()]}),e=>e.code==='GMAIL_CONTEXT_SEQUENCE');
});
test('unmatched contacts and failed metadata reads create visible partial coverage',async()=>{
  const s=await setup();search(s,['invented-message','second-message']);
  const result=s.broker.accept({ownerRef:s.scope.ownerRef,ref:s.ref,messages:[message('invented-message','Other <other@example.invalid>'),
    {message_id:'second-message',source_status:'unavailable'}]});
  assert.equal(result.source_state,'partial');assert.equal(result.message_count,0);assert.equal(result.source_gaps.length,2);
});
