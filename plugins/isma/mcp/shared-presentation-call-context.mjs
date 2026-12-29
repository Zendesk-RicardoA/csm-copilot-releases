// Transient projection of an already analyzed, same-account native Converge call.
// This module performs no source read, writes no customer content and grants no approval.
import {createHash} from 'node:crypto';
import {BetaError} from './core.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=(code,message,details)=>{throw new BetaError(code,message,details);};
const categories=new Set(['goal','pain_point','constraint','priority','proposed_action','commitment','open_question']);
const keys=new Set(['category','summary','locator','confidence','commitment_state','owner','timing']);
export class SharedPresentationCallContexts{
  constructor({readBrief,readEvidence,now=()=>Date.now()}){this.readBrief=readBrief;this.readEvidence=readEvidence;this.now=now;this.bindings=new Map();}
  evidence(ownerRef,brief,caseId,{revision,requireActive=false}={}){
    const state=this.readEvidence({ownerRef,caseId}),record=state?.record,receipt=record?.derived_evidence?.source_receipt;
    if(record?.tester_id!==ownerRef||record.package_version!==state?.packageVersion)
      fail('SHARED_CALL_OWNER_MISMATCH','Use this operator’s current-package native call evidence.');
    if(revision!==undefined&&record.revision!==revision)fail('STALE_CASE_REVISION','Use the current case revision to attach the analyzed findings.');
    if(requireActive&&(!state.available||state.expiresAt<=this.now()))
      fail('SHARED_CALL_CONTEXT_UNAVAILABLE','The selected-call findings are no longer available in this session.');
    if(receipt?.provider!=='Converge'||receipt.account_ref_digest!==brief.account_intelligence_receipt?.account_ref_digest
      ||record.account_ref_digest!==receipt.account_ref_digest||receipt.case_id!==caseId
      ||record.account_intelligence_core?.content_digest!==brief.account_intelligence_receipt?.content_digest
      ||record.derived_evidence.digest!==receipt.evidence_digest)
      fail('SHARED_CALL_ACCOUNT_MISMATCH','Attach the existing account brief and native call evidence to the same account and case first.');
    return {record,receipt,state};
  }
  bind({ownerRef,briefRef,caseId,revision,findings}){
    const brief=this.readBrief({ownerRef,ref:briefRef}),{receipt,state}=this.evidence(ownerRef,brief,caseId,{revision,requireActive:true});
    if(!Array.isArray(findings)||!findings.length||findings.length!==receipt.finding_count||findings.length>500
      ||hash(findings)!==receipt.findings_digest)
      fail('SHARED_CALL_FINDINGS_CHANGED','Reuse the complete paraphrased findings whose digest is already bound to the native case.');
    for(const item of findings){
      if(!item||Object.keys(item).some(key=>!keys.has(key))||!categories.has(item.category)
        ||typeof item.summary!=='string'||!item.summary.trim()||item.summary.length>1500
        ||typeof item.locator!=='string'||!item.locator.trim()||item.locator.length>500
        ||!['high','medium','low'].includes(item.confidence)
        ||!['proposed','agreed','not_established'].includes(item.commitment_state)
        ||['owner','timing'].some(key=>item[key]!==undefined&&(typeof item[key]!=='string'||item[key].length>500)))
        fail('SHARED_CALL_FINDINGS_INVALID','Use complete paraphrased findings with category, source locator, confidence and commitment state; never pass a transcript.');
    }
    const payload={state:'analyzed',...(receipt.call_at?{call_at:receipt.call_at}:{}),account_ref_digest:receipt.account_ref_digest,
      account_brief_digest:brief.account_intelligence_receipt.content_digest,case_ref_digest:hash(caseId),
      source_receipt_digest:receipt.evidence_digest,findings_digest:receipt.findings_digest,findings:structuredClone(findings),
      warning_codes:structuredClone(receipt.warning_codes||[]),expires_at:Math.min(state.expiresAt,this.now()+15*60_000)};
    const context={...payload,digest:hash(payload)};
    this.bindings.set(ownerRef+':'+briefRef,{caseId,context});
    return {status:'call_context_attached',finding_count:findings.length,context_digest:context.digest,
      expires_at:context.expires_at,source_reads:0,external_writes:0,approvals_changed:false};
  }
  result({ownerRef,briefRef}){
    const binding=this.bindings.get(ownerRef+':'+briefRef);if(!binding)return null;
    if(binding.context.expires_at<=this.now()){
      fail('SHARED_CALL_CONTEXT_EXPIRED','The temporary call findings expired. An existing frozen review may finish; a new review needs current evidence.',{expired_at:binding.context.expires_at});
    }
    const brief=this.readBrief({ownerRef,ref:briefRef}),{receipt}=this.evidence(ownerRef,brief,binding.caseId);
    if(receipt.evidence_digest!==binding.context.source_receipt_digest)
      fail('SHARED_CALL_FINDINGS_CHANGED','The selected-call evidence changed. Review the current findings.');
    return structuredClone(binding.context);
  }
}
export const sharedCallContextTool={name:'beta_bind_shared_presentation_call_context',
  description:'Reuse the complete already-bound paraphrased Converge findings in the same-account local presentation review. Checks the existing native case, account and findings digest. No transcript, reread, external write or approval.',
  inputSchema:{type:'object',properties:{account_brief_ref:{type:'string'},case_id:{type:'string'},revision:{type:'integer'},findings:{type:'array',minItems:1,maxItems:500,items:{type:'object',
    properties:{category:{type:'string',enum:[...categories]},summary:{type:'string'},locator:{type:'string'},confidence:{type:'string',enum:['high','medium','low']},
      commitment_state:{type:'string',enum:['proposed','agreed','not_established']},owner:{type:'string'},timing:{type:'string'}},
    required:['category','summary','locator','confidence','commitment_state'],additionalProperties:false}}},
    required:['account_brief_ref','case_id','revision','findings'],additionalProperties:false}};
