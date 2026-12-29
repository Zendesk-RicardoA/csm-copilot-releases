import Native from '../shared-presentations/src/native-contract.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {SharedPresentationCallContexts} from '../mcp/shared-presentation-call-context.mjs';
import {inventedSharedInput} from './fixtures/shared-presentation-fixture.mjs';
import {sharedLayoutRequirements,buildVerifiedIsmaProposal,measuredSharedTrends} from '../shared-presentations/src/verified-isma-proposal.mjs';
import {prepareVerifiedLayoutHandoff} from '../shared-presentations/src/approved-layout-handoff.mjs';
import {readApprovedDesign} from '../shared-presentations/src/design-library.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function context(){
 const {result,input}=inventedSharedInput(),ownerRef='invented-owner',caseId='invented-call-case';
 const findings=[{category:'goal',summary:'Make urgent deliveries easier to prioritize.',locator:'12:08 · priority discussion',confidence:'high',commitment_state:'not_established'}];
 const receipt={provider:'Converge',account_ref_digest:input.account_ref,case_id:caseId,evidence_digest:hash('native receipt'),findings_digest:hash(findings),finding_count:findings.length,warning_codes:[]};
 const record={tester_id:ownerRef,package_version:'invented-package',revision:4,account_ref_digest:input.account_ref,account_intelligence_core:{content_digest:result.account_intelligence_receipt.content_digest},derived_evidence:{digest:receipt.evidence_digest,source_receipt:receipt}};
 let now=1000,state={record,packageVersion:'invented-package',available:true,expiresAt:901000};
 const bridge=new SharedPresentationCallContexts({readBrief:()=>result,readEvidence:()=>state,now:()=>now});
 return {result,input,findings,record,bridge,bind:{ownerRef,briefRef:'invented-brief',caseId,revision:4,findings},get:()=>bridge.result({ownerRef,briefRef:'invented-brief'}),state,advance:()=>now+=900001};
}
test('the exact native call findings reach the proposal without a reread or an approval',()=>{
 const h=context(),bound=h.bridge.bind(h.bind);
 assert.equal(bound.source_reads,0);assert.equal(bound.external_writes,0);assert.equal(bound.approvals_changed,false);
 h.result.shared_call_context=h.get();
 const requirements=sharedLayoutRequirements(h.result);
 const finding=requirements.recent_interactions.find(item=>item.kind==='Analyzed call finding');
 assert.equal(finding.details.summary,h.findings[0].summary);assert.equal(finding.details.commitment_state,'not_established');
 h.input.source_digest=requirements.source_digest;h.input.recommendations[0].source_refs=[finding.sourceRef];
 const proposal=buildVerifiedIsmaProposal(h.result,h.input);
 assert.deepEqual(proposal.research.callContext.findings,h.findings);
 assert.ok(proposal.recommendations[0].source_refs.includes(finding.sourceRef));
 h.input.recommendations[0].source_refs=['account:'+requirements.source_digest];
 assert.throws(()=>buildVerifiedIsmaProposal(h.result,h.input),{code:'CALL_FINDINGS_NOT_USED'});
});
test('changed findings, another account, another owner, expired selections and transcripts are rejected',()=>{
 let h=context();const changed=structuredClone(h.bind);changed.findings[0].summary='An unsupported commitment.';
 assert.throws(()=>h.bridge.bind(changed),{code:'SHARED_CALL_FINDINGS_CHANGED'});
 h=context();h.record.account_ref_digest=hash('another account');assert.throws(()=>h.bridge.bind(h.bind),{code:'SHARED_CALL_ACCOUNT_MISMATCH'});
 h=context();h.record.tester_id='another-owner';assert.throws(()=>h.bridge.bind(h.bind),{code:'SHARED_CALL_OWNER_MISMATCH'});
 h=context();h.state.available=false;assert.throws(()=>h.bridge.bind(h.bind),{code:'SHARED_CALL_CONTEXT_UNAVAILABLE'});
 h=context();h.findings[0].transcript='An arbitrary source transcript';h.record.derived_evidence.source_receipt.findings_digest=hash(h.findings);
 assert.throws(()=>h.bridge.bind(h.bind),{code:'SHARED_CALL_FINDINGS_INVALID'});
 h=context();h.bridge.bind(h.bind);h.advance();assert.throws(h.get,{code:'SHARED_CALL_CONTEXT_EXPIRED'});
});
test('maintained slides cannot disappear without an evidence-linked decision or acquire rewritten product claims',()=>{
 const {result,input}=inventedSharedInput();delete input.library_slide_decisions;
 assert.throws(()=>buildVerifiedIsmaProposal(result,input),{code:'MAINTAINED_SLIDE_DECISION_REQUIRED'});
 const h=inventedSharedInput(),choice=h.input.library_slide_decisions.find(item=>item.role==='maintained_sla');
 choice.include=true;h.input.selected_roles.splice(h.input.selected_roles.indexOf('phase_detail:phase_2')+1,0,'maintained_sla');
 const p=buildVerifiedIsmaProposal(h.result,h.input),{defaults}=readApprovedDesign('meeting_prep');
 assert.deepEqual(p.fields.maintained_sla,defaults.maintained_sla);
 const page={width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}},scope={accountId:p.accountId,sourceDigest:p.sourceVersion};
 assert.ok(prepareVerifiedLayoutHandoff(p,page,scope).expected.roles.includes('maintained_sla'));
 p.fields.maintained_sla.native_05='The product guarantees a particular business result.';
 assert.throws(()=>prepareVerifiedLayoutHandoff(p,page,scope),{code:'MAINTAINED_COPY_CHANGED'});
});

test('baseline bars use measured periods and maintained source slides remain unchanged',()=>{
 const h=inventedSharedInput(),{design,defaults}=readApprovedDesign('meeting_prep');
 h.result.account_brief.sections.support_operations.facts.metric_table=[{metric:'Tickets created',trend:Array.from({length:24},(_,i)=>({
  period:new Date(Date.UTC(2024,6+i,1)).toISOString().slice(0,7),value:(i+1)*100
 }))}];
 h.result.account_intelligence_receipt.content_digest=hash(h.result.account_brief);
 h.input.source_digest=h.result.account_intelligence_receipt.content_digest;
 const ref='account:'+h.input.source_digest;h.input.recommendations.forEach(x=>x.source_refs=[ref]);h.input.library_slide_decisions.forEach(x=>x.source_refs=[ref]);
 const choice=h.input.library_slide_decisions.find(x=>x.role==='maintained_explore');choice.include=true;
 h.input.fields.baseline=structuredClone(defaults.baseline);
 h.input.fields.volume_trend=Object.fromEntries(design.slides.find(s=>s.role==='volume_trend').nodes.filter(n=>n.field&&n.text&&!/_series$/.test(n.field)).map(n=>[n.field,defaults.volume_trend[n.field]]));
 h.input.volume_insights=['Concentrate coverage where the new work enters the queue.'];
 h.input.selected_roles=design.slides.map(x=>x.role).filter(role=>h.input.selected_roles.includes(role)||['baseline','maintained_explore','volume_trend'].includes(role));
 const p=buildVerifiedIsmaProposal(h.result,h.input),plan=prepareVerifiedLayoutHandoff(p,{width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}},{accountId:p.accountId,sourceDigest:p.sourceVersion});
 assert.deepEqual(p.trendData.volume.insights,h.input.volume_insights);
 assert.equal(p.trendData.volume.priorYear.values.length,12);
 assert.ok(plan.expectedText.some(x=>x.text==='Jul 2024–Jun 2025'));
 assert.ok(plan.expectedText.some(x=>x.text==='Tickets created per month, excluding AI Agent and pre-agent tickets.'));
 assert.ok(!plan.expectedText.some(x=>/Illustrative values for visual regression/.test(x.text)));
 const fields=plan.expected.renderedFields,months=['Jan','Feb','Mar','Apr','May','Jun'];
 const maintained=design.slides.find(x=>x.role==='maintained_explore');
 assert.equal(maintained.miniChart,undefined);
 for(const n of maintained.nodes.filter(n=>n.text?.plain.trim()))assert.ok(plan.expectedText.some(x=>x.text.trimEnd()===n.text.plain.trimEnd()));
 assert.deepEqual(months.map((_,i)=>fields.find(x=>x.role==='baseline'&&x.field==='baseline_period_'+(i+1)).text),months);
});

test('a measured year-ago month never becomes an invented prior-year chart series',()=>{
 const core={sections:{support_operations:{facts:{metric_table:[{metric:'Tickets created',current_value:600,year_ago_value:300,year_ago_period:'Year-ago month ending 2025-06',year_over_year_change_pct:100,trend:Array.from({length:6},(_,i)=>({period:'2026'+String(i+1).padStart(2,'0'),value:(i+1)*100}))}]}}}};
 const series=measuredSharedTrends(core).volume;
 assert.equal(series.priorYear,undefined);assert.equal(series.summaryChange,undefined);
 assert.equal(Native.trendIssue(series,'volume'),null);
 assert.equal(series.insights,undefined);
 assert.deepEqual(series.values,[100,200,300,400,500,600]);
});
