// Native brief -> owner-bound local review -> separately authorized desktop draft.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {BetaError} from './core.mjs';
import {buildAccountIntelligenceDisplay} from './account-intelligence-display.mjs';
import {sharedLayoutRequirements,buildVerifiedIsmaProposal,verifiedResearch} from '../shared-presentations/src/verified-isma-proposal.mjs';
import {startLocalPresentationReview} from '../shared-presentations/src/local-presentation-review.mjs';
import {readPresenterPortrait} from '../shared-presentations/src/approved-layout-handoff.mjs';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stop=(code,message)=>{throw new BetaError(code,message);};
export class SharedPresentationReviews {
  constructor({readBrief,briefExpiry,currentReceipt=()=>null,auditDir,now=()=>Date.now(),resolvePresenterPortrait=()=>null}){
    this.readBrief=readBrief;this.briefExpiry=briefExpiry;this.currentReceipt=currentReceipt;this.auditDir=auditDir;this.now=now;this.jobs=new Map();
    this.resolvePresenterPortrait=resolvePresenterPortrait;
  }
  source(ownerRef,briefRef){
    const result=this.readBrief({ownerRef,ref:briefRef});
    if(!result.account_brief)return result;
    const callContext=result.shared_call_context?{state:'available',finding_count:result.shared_call_context.findings.length,note:'The analyzed call findings below belong to this exact account and native case. Goals, proposed actions and commitments remain separate.'}:null;
    const display=buildAccountIntelligenceDisplay(result.account_brief,{callContext});
    const details=buildAccountIntelligenceDisplay(result.account_brief,{callContext,displayDetails:display.detail_catalog.map(item=>item.id)});
    return {...result,account_brief_display:display,account_brief_details:details};
  }
  requirements({ownerRef,accountBriefRef,workflow='meeting_prep'}){
    return sharedLayoutRequirements(this.source(ownerRef,accountBriefRef),workflow);
  }
  async start({ownerRef,accountBriefRef,input}){
    this.prune();
    const source=this.source(ownerRef,accountBriefRef),proposal=buildVerifiedIsmaProposal(source,input),bound=verifiedResearch(source);
    const sourceExpiresAt=this.briefExpiry({ownerRef,ref:accountBriefRef});
    if(sourceExpiresAt<=this.now())stop('SHARED_ACCOUNT_EVIDENCE_REQUIRED','Start this review from still-valid native account evidence.');
    // Only the trusted desktop host can choose a private presenter asset.
    const presenterPortraitPath=proposal.workflow==='meeting_prep'?await this.resolvePresenterPortrait({ownerRef}):null;
    const presenter=presenterPortraitPath?{
      presenterPortraitPath,presenterPortraitSha256:readPresenterPortrait(presenterPortraitPath).sha256
    }:{};
    const inputDigest=digest(presenterPortraitPath?{proposal,...presenter}:proposal);
    // Freeze the exact evidence already in the proposal for a full bounded
    // review window. The source/temporary-chart cache is a separate lifetime.
    const expiresAt=this.now()+15*60_000;
    const identical=[...this.jobs.entries()].find(([,j])=>j.ownerRef===ownerRef&&j.inputDigest===inputDigest&&j.expiresAt>this.now());
    if(identical)return {status:'review_ready',review_ref:identical[0],local_review_url:identical[1].review.url,reused:true,expires_at:identical[1].expiresAt,external_writes:0};
    const ref=randomBytes(18).toString('base64url');
    const review=await startLocalPresentationReview({proposal,...presenter,now:this.now,expiresAt,assertCurrent:async()=>{
      const latest=this.currentReceipt({ownerRef,accountRefDigest:bound.accountId});
      if(latest&&latest.content_digest!==bound.receipt.content_digest)stop('SHARED_SOURCE_CHANGED','A newer account brief is available. Review its current version.');
      let current;
      try{current=verifiedResearch(this.source(ownerRef,accountBriefRef));}
      catch(error){
        if(error.code==='MEETING_PREP_BRIEF_UNAVAILABLE'&&this.now()>=sourceExpiresAt)return;
        if(error.code==='SHARED_CALL_CONTEXT_EXPIRED'&&this.now()>=bound.callContext?.expires_at)return;
        throw error;
      }
      if(current.accountId!==bound.accountId||current.sourceDigest!==bound.sourceDigest)stop('SHARED_SOURCE_CHANGED','The source account evidence changed. Review its current version.');
    }});
    const cleanup=setTimeout(()=>{review.close();this.jobs.delete(ref);},Math.max(1,expiresAt-this.now()));cleanup.unref?.();
    this.jobs.set(ref,{ownerRef,accountBriefRef,inputDigest,review,expiresAt,sourceDigest:bound.sourceDigest,cleanup});
    return {status:'review_ready',review_ref:ref,local_review_url:review.url,expires_at:expiresAt,external_writes:0,
      next_action:'Open this private local page. Review all source gaps, proposed recommendations and selected slides. Use this version, then separately authorize its private Google Slides draft. No customer data is sent to the hosted demo.'};
  }
  prune(){for(const[ref,j]of this.jobs)if(j.expiresAt<=this.now()){clearTimeout(j.cleanup);j.review.close();this.jobs.delete(ref);}}
  job(ownerRef,ref){this.prune();const job=this.jobs.get(ref);if(!job||job.ownerRef!==ownerRef)stop('SHARED_REVIEW_UNAVAILABLE','This private review is unavailable or belongs to another person.');return job;}
  async status({ownerRef,reviewRef}){return {review_ref:reviewRef,...await this.job(ownerRef,reviewRef).review.status()};}
  async claim({ownerRef,reviewRef,contentDigest,folderId}){
    const job=this.job(ownerRef,reviewRef);
    if(typeof folderId!=='string'||!folderId.trim()||folderId.length>200||/[\s/]/.test(folderId))stop('PRIVATE_FOLDER_REQUIRED','Use the verified owner-only Google output folder.');
    const key=digest({ownerRef,contentDigest,folderId}),audit=path.join(this.auditDir,key+'.json');
    await fs.mkdir(this.auditDir,{recursive:true,mode:0o700});
    let handle;try{handle=await fs.open(audit,'wx',0o600);}catch(e){if(e.code==='EEXIST')stop('SHARED_DRAFT_ALREADY_REQUESTED','This exact draft was already requested. Reconcile its existing provider result; do not create a duplicate.');throw e;}
    let claimed;
    try{claimed=await job.review.claim({contentDigest});}
    catch(e){await handle.close();await fs.unlink(audit);throw e;}
    job.requestRef=randomBytes(18).toString('base64url');job.runtimePath=path.join(this.auditDir,key+'.runtime.json');
    job.expected=claimed.plan.expected;
    job.isRenewal=claimed.plan.expected.roles.includes('progress');
    job.scope={jobKey:key,contentDigest,designDigest:claimed.plan.designDigest,actorRef:ownerRef,folderId};
    await handle.writeFile(JSON.stringify({schema_version:'1.0',request_ref:job.requestRef,content_digest:contentDigest,state:'draft_action_pending',requested_at:this.now()})+'\n');await handle.close();job.auditPath=audit;
    return {status:'draft_action_pending',review_ref:reviewRef,draft_request_ref:job.requestRef,
      native_plan:claimed.plan,authorization:{...job.scope,explicit:true,expiresAt:job.expiresAt},
      host_execution:{google_connection:'existing_desktop_google_tools',writer_module:'shared-presentations/src/desktop-google-writer.mjs',
        adapter_module:'shared-presentations/src/google-connector-client.mjs',
        journal_control:'beta_shared_presentation_build_journal',completion_control:'beta_complete_shared_presentation_draft'},
      next_action:job.isRenewal
        ?'Run executeSharedPresentation with the exact approved renewal deck ID from this private session, the existing owner-only copier, and the same journal. Verify the complete 13-slide private deck.'
        :'Run the packaged native writer with the existing desktop Google tools and journal control. Verify the private destination and exact native result.'};
  }
  requested(ownerRef,reviewRef,requestRef){
    const job=this.job(ownerRef,reviewRef);if(!job.requestRef||job.requestRef!==requestRef)stop('SHARED_DRAFT_REQUEST_MISMATCH','Use the same reviewed draft operation.');return job;
  }
  async journal({ownerRef,reviewRef,requestRef,operation,leaseToken,state}){
    const job=this.requested(ownerRef,reviewRef,requestRef);
    if(operation==='lock'){if(job.lease)stop('SHARED_BUILD_BUSY','This same draft already has an active desktop writer.');job.lease=randomBytes(18).toString('base64url');return {lease_token:job.lease};}
    if(!leaseToken||job.lease!==leaseToken)stop('SHARED_BUILD_LEASE_REQUIRED','Use this draft writer\'s exclusive journal lease.');
    if(operation==='read'){try{return {state:JSON.parse(await fs.readFile(job.runtimePath,'utf8'))};}catch(e){if(e.code==='ENOENT')return {state:null};throw e;}}
    if(operation==='read_renewal'||operation==='write_renewal'){
      if(!job.isRenewal)stop('SHARED_NATIVE_VERIFICATION_REQUIRED','Use the approved renewal draft operation.');
      if(operation==='read_renewal')return {state:job.renewalAssembly??null};
      if(!job.nativeComplete)stop('SHARED_NATIVE_VERIFICATION_REQUIRED','Verify the generated renewal slides first.');
      const previous=job.renewalAssembly,assembly=state?.assembly;
      const sha=value=>typeof value==='string'&&/^sha256:[a-f0-9]{64}$/.test(value);
      const ids=assembly?.copied;
      if(!state||Object.keys(state).some(key=>!['templateDigest','assembly'].includes(key))
        ||!(/^[a-f0-9]{64}$/.test(state.templateDigest??''))||previous&&previous.templateDigest!==state.templateDigest
        ||!assembly||Object.keys(assembly).some(key=>!['stage','fingerprints','copied'].includes(key))
        ||!Array.isArray(assembly.fingerprints)||assembly.fingerprints.length!==job.expected.slideCount||!assembly.fingerprints.every(sha)
        ||!['copy_pending','copied','ordered'].includes(assembly.stage)
        ||(assembly.stage==='copy_pending'?ids!==undefined:!Array.isArray(ids)||ids.length!==9||new Set(ids).size!==9
          ||ids.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(id)))
        ||(previous&&JSON.stringify(previous.assembly.fingerprints)!==JSON.stringify(assembly.fingerprints))
        ||(previous?.assembly.stage==='ordered'&&assembly.stage!=='ordered')
        ||(previous?.assembly.stage==='copied'&&assembly.stage==='copy_pending')
        ||(previous?.assembly.copied&&JSON.stringify(previous.assembly.copied)!==JSON.stringify(ids))
        ||(!previous&&assembly.stage!=='copy_pending'))
        stop('SHARED_BUILD_JOURNAL_INVALID','Keep only the verified renewal assembly stage for this draft.');
      job.renewalAssembly=structuredClone(state);
      return {saved:true};
    }
    if(operation==='write'){
      const allowed=new Set(['scope','status','cursor','pending','presentationId','destinationVerified','revision','structureCreated','notesWritten','proof','completedAt']);
      if(!state||Object.keys(state).some(k=>!allowed.has(k))||JSON.stringify(state.scope)!==JSON.stringify(job.scope)||JSON.stringify(state).length>8000)
        stop('SHARED_BUILD_JOURNAL_INVALID','Persist only this operation\'s minimal native build state, never customer content.');
      const textRef=value=>typeof value==='string'&&value.length>0&&value.length<=300&&!/[\s]/.test(value);
      const proof=state.proof;
      if(!['new','created','complete'].includes(state.status)||!Number.isInteger(state.cursor)||state.cursor<0||state.cursor>20000
        ||state.pending!==undefined&&!/^(create-private-presentation|verify-private-destination|create-slide-structure|native-content-[0-9]+|write-private-source-notes)$/.test(state.pending)
        ||['presentationId','revision'].some(k=>state[k]!==undefined&&!textRef(state[k]))
        ||['destinationVerified','structureCreated','notesWritten'].some(k=>state[k]!==undefined&&typeof state[k]!=='boolean')
        ||proof&&(Object.keys(proof).some(k=>!['ownerOnly','slides','editableTextShapes','decorativeImages','sourceNotes','url'].includes(k))
          ||proof.ownerOnly!==true||['slides','editableTextShapes','decorativeImages','sourceNotes'].some(k=>!Number.isInteger(proof[k])||proof[k]<0)
          ||proof.url!==undefined&&!(typeof proof.url==='string'&&/^https:\/\/docs\.google\.com\/presentation\/d\/[A-Za-z0-9_-]+\/edit(?:\?usp=drivesdk)?$/.test(proof.url))))
        stop('SHARED_BUILD_JOURNAL_INVALID','Keep only this operation’s minimal provider state and verification counts.');
      if(state.status==='complete'&&(!proof||proof.slides!==job.expected.slideCount||proof.sourceNotes!==job.expected.slideCount
        ||proof.editableTextShapes!==job.expected.editableTextShapes||proof.decorativeImages!==job.expected.decorativeAssets))
        stop('SHARED_NATIVE_VERIFICATION_REQUIRED','The native verification counts do not match the reviewed plan.');
      const temporary=job.runtimePath+'.next';await fs.writeFile(temporary,JSON.stringify(state)+'\n',{mode:0o600});await fs.rename(temporary,job.runtimePath);job.nativeComplete=state.status==='complete';
      return {saved:true};
    }
    if(operation==='unlock'){delete job.lease;return {released:true};}
    stop('SHARED_BUILD_JOURNAL_OPERATION','Use a supported journal operation.');
  }
  async complete({ownerRef,reviewRef,requestRef,providerVerified,artifactDigest}){
    const job=this.requested(ownerRef,reviewRef,requestRef);
    if(providerVerified!==true||!job.nativeComplete||job.isRenewal&&job.renewalAssembly?.assembly.stage!=='ordered'||!/^[a-f0-9]{64}$/.test(artifactDigest||''))stop('SHARED_NATIVE_VERIFICATION_REQUIRED','Verify the exact native text, notes, slide order and owner-only destination before recording creation.');
    await job.review.complete({private_draft_created:true,artifact_digest:artifactDigest,rendered_review_required:true});
    await fs.writeFile(job.auditPath,JSON.stringify({schema_version:'1.0',request_ref:requestRef,content_digest:job.scope.contentDigest,artifact_digest:artifactDigest,state:'draft_created',completed_at:this.now()})+'\n',{mode:0o600});
    await fs.rm(job.runtimePath,{force:true});
    return {status:'draft_created',private_draft_created:true,rendered_review_required:true,next_action:'Open the private Google Slides draft and review every rendered slide. Creation does not record human design approval.'};
  }
  close(){for(const j of this.jobs.values()){clearTimeout(j.cleanup);j.review.close();}this.jobs.clear();}
}
export const sharedPresentationTools=[
  {name:'beta_get_shared_presentation_requirements',description:'Reuse a finished owner-bound account brief to obtain complete shared-layout fields, source research, dated recent interactions and gaps. No source read, private template setup or artifact creation.',inputSchema:{type:'object',properties:{account_brief_ref:{type:'string'},workflow:{type:'string',enum:['meeting_prep','renewal_brief']}},required:['account_brief_ref'],additionalProperties:false}},
  {
    name:'beta_start_shared_presentation_review',
    description:'Prepare the complete local presentation review from the same cached native account brief and proposed customer wording. Customer data stays on this desktop. No Google artifact is created.',
    inputSchema:{
      type:'object',
      properties:{
        account_brief_ref:{type:'string'},
        workflow:{type:'string',enum:['meeting_prep','renewal_brief']},
        account_ref:{type:'string'},
        source_digest:{type:'string'},
        account_display_label:{type:'string',minLength:1,maxLength:120},
        fields:{type:'object'},
        selected_roles:{type:'array',items:{type:'string'}},
        additional_supporting_slides:{type:'array',items:{type:'object'}},
        library_slide_decisions:{type:'array',items:{
          type:'object',
          properties:{
            role:{type:'string'},phase:{type:'integer',minimum:1,maximum:4},include:{type:'boolean'},
            reason:{type:'string'},source_refs:{type:'array',items:{type:'string'}}
          },
          required:['role','phase','include','reason','source_refs'],
          additionalProperties:false
        }},
        volume_insights:{type:'array',minItems:1,maxItems:4,items:{type:'string',minLength:1,maxLength:108}},
        summary_resource_urls:{type:'array',maxItems:4,items:{type:['string','null']}},
        metric_reviews:{type:'array',items:{
          type:'object',
          properties:{
            metric:{type:'string'},
            status:{type:'string',enum:['needs_validation']},
            slide_fields:{type:'array',items:{
              type:'object',
              properties:{role:{type:'string'},field:{type:'string'}},
              required:['role','field'],
              additionalProperties:false
            }}
          },
          required:['metric','status','slide_fields'],
          additionalProperties:false
        }},
        card_count:{type:'integer',minimum:1,maximum:3},
        recommendations:{type:'array',items:{type:'object'}}
      },
      required:['account_brief_ref','workflow','account_ref','source_digest','fields','selected_roles','recommendations'],
      additionalProperties:false
    }
  },
  {name:'beta_shared_presentation_status',description:'Check the same owner-bound local presentation review. Human review and private-draft authorization are separate; never infer either from opening the page.',inputSchema:{type:'object',properties:{review_ref:{type:'string'}},required:['review_ref'],additionalProperties:false}},
  {name:'beta_claim_shared_presentation_draft',description:'After the user reviews and explicitly authorizes the exact version in the local page, claim one private native Google Slides operation. Returns its native plan for the existing desktop Google connection. Repeated or uncertain creates cannot start another deck.',inputSchema:{type:'object',properties:{review_ref:{type:'string'},content_digest:{type:'string'},private_folder_id:{type:'string'}},required:['review_ref','content_digest','private_folder_id'],additionalProperties:false}},
  {name:'beta_shared_presentation_build_journal',description:'Desktop writer bookkeeping for one already authorized private draft. Holds only minimal runtime provider identifiers outside Git; never accepts customer wording or source exports. Does not execute a Google call.',inputSchema:{type:'object',properties:{review_ref:{type:'string'},draft_request_ref:{type:'string'},operation:{type:'string',enum:['lock','read','write','read_renewal','write_renewal','unlock']},lease_token:{type:'string'},state:{type:'object'}},required:['review_ref','draft_request_ref','operation'],additionalProperties:false}},
  {name:'beta_complete_shared_presentation_draft',description:'Record a provider-verified private native draft and delete its temporary identifier payload. Records no rendered human approval and performs no external write.',inputSchema:{type:'object',properties:{review_ref:{type:'string'},draft_request_ref:{type:'string'},provider_verified:{type:'boolean'},artifact_ref_digest:{type:'string'}},required:['review_ref','draft_request_ref','provider_verified','artifact_ref_digest'],additionalProperties:false}},
];
