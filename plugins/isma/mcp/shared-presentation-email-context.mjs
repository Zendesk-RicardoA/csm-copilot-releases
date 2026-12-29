// Same-account native contact scope and Gmail metadata only. No bodies or writes.
import {createHash,randomBytes} from 'node:crypto';
import {BetaError} from './core.mjs';
import {buildMeetingPrepCaseAccountScopeSql,resolveMeetingPrepBriefAccount} from './meeting-prep-account-brief.mjs';
import {readCoreContactEvidenceWithSession,buildContactDetailLookupSql,applyContactDetailLookup} from './journey-a-contact-evidence.mjs';
import {verifyManagerSelectedAccountWithSession} from './manager-account-search.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stop=(code,message)=>{throw new BetaError(code,message);};
const finishedBrief=brief=>{
  const receipt=brief?.account_intelligence_receipt,core=brief?.account_brief;
  if(!['ready','partial','complete'].includes(brief?.status)||core?.contract!=='AccountIntelligenceCoreV1'
    ||core.account?.identity_state!=='authoritative'||!core.account.display_name
    ||!/^[a-f0-9]{64}$/.test(receipt?.account_ref_digest||'')||receipt?.content_digest!==hash(core))
    stop('SHARED_ACCOUNT_EVIDENCE_REQUIRED','Finish the same-account native brief before its email lookup.');
  return receipt;
};
const containsBody=node=>Boolean(node&&(node.body?.data||node.body?.content
  ||node.parts?.some(containsBody)));
export async function readSharedEmailContactScope({brief,session,managerAuthority}){
  const accountRef=brief.account_intelligence_receipt?.account_ref_digest;
  if(!/^[a-f0-9]{64}$/.test(accountRef||''))stop('SHARED_ACCOUNT_EVIDENCE_REQUIRED','Use the exact finished account brief.');
  let selected;
  if(brief.account_scope==='manager_selected_account'){
    if(!managerAuthority)stop('MANAGER_SOURCE_AUTHORITY_REQUIRED','Use the signed-in manager account permissions.');
    selected=await verifyManagerSelectedAccountWithSession({session,selection:{accountRefDigest:accountRef},authority:managerAuthority});
  }else selected=resolveMeetingPrepBriefAccount(await session.query(buildMeetingPrepCaseAccountScopeSql(accountRef),{timeoutMs:120000}));
  if(!selected?.accountId)stop('SHARED_ACCOUNT_SCOPE_CHANGED','The selected account is no longer available in this source scope.');
  let contacts=await readCoreContactEvidenceWithSession({accountId:selected.accountId,accountName:brief.account_brief.account.display_name,session});
  const pendingIds=contacts.contacts.filter(c=>c.contact_detail_state==='pending').map(c=>contacts.runtimeContactIds.get(c.contact_ref)).filter(Boolean);
  if(pendingIds.length){
    let rows=[],state='checked';
    try{rows=await session.query(buildContactDetailLookupSql(selected.accountId,pendingIds),{timeoutMs:120000});}
    catch(error){state=error?.code==='SNOWFLAKE_SESSION_TIMEOUT'?'timed_out':'unavailable';}
    contacts=applyContactDetailLookup(contacts,rows,{accountId:selected.accountId,state});
  }
  return {addresses:[...contacts.runtimeContactEmails.values()],request:contacts.gmail_metadata_request,
    gaps:[...(contacts.source_gap_codes||[]),...(contacts.source_limit_reached?['The contact snapshot reached its 100-contact limit; email coverage is limited to those returned contacts.']:[])]};
}
export class SharedPresentationEmailContexts {
  constructor({readBrief,readScope,now=()=>Date.now()}){this.readBrief=readBrief;this.readScope=readScope;this.now=now;this.jobs=new Map();}
  prune(){for(const [ref,j]of this.jobs)if(j.expiresAt<=this.now())this.jobs.delete(ref);}
  job(ownerRef,ref){this.prune();const j=this.jobs.get(ref);if(!j||j.ownerRef!==ownerRef)stop('SHARED_EMAIL_CONTEXT_UNAVAILABLE','Use the current owner-bound email-context reference.');
    const receipt=finishedBrief(this.readBrief({ownerRef,ref:j.briefRef}));
    if(receipt.content_digest!==j.accountDigest||receipt.account_ref_digest!==j.accountRef)stop('SHARED_SOURCE_CHANGED','Use the current account evidence for this email context.');
    return j;}
  start({ownerRef,briefRef}){
    this.prune();const brief=this.readBrief({ownerRef,ref:briefRef}),receipt=finishedBrief(brief);
    const existing=[...this.jobs.entries()].find(([,j])=>j.ownerRef===ownerRef&&j.briefRef===briefRef&&j.accountDigest===receipt.content_digest);
    if(existing)return this.poll({ownerRef,ref:existing[0]});
    const ref=randomBytes(18).toString('base64url'),job={ownerRef,briefRef,accountRef:receipt.account_ref_digest,accountDigest:receipt.content_digest,
      expiresAt:this.now()+15*60_000,state:'contact_scope_in_progress',gaps:[],messages:[],seen:new Map(),addresses:[]};
    this.jobs.set(ref,job);
    Promise.resolve().then(()=>this.readScope({ownerRef,briefRef,brief})).then(scope=>{
      job.addresses=[...new Set(scope.addresses.map(a=>a.trim().toLowerCase()))];job.gaps.push(...scope.gaps);
      if(!scope.request||!job.addresses.length){job.gaps.push('No usable named-account contact addresses were available. Gmail was not searched.');this.finish(job,'unavailable');}
      else{job.search={tool:'gmail_search_email_ids',arguments:{query:scope.request.query+' newer_than:180d',max_results:25}};job.state='gmail_search_required';}
    }).catch(error=>{job.gaps.push(error.code||'The native contact scope could not be checked. Gmail was not searched.');this.finish(job,'unavailable');});
    return this.poll({ownerRef,ref});
  }
  poll({ownerRef,ref}){
    const j=this.job(ownerRef,ref);
    return {email_context_ref:ref,status:j.state,expires_at:j.expiresAt,
      ...(j.state==='gmail_search_required'?{native_request:j.search}:{}),
      ...(j.state==='gmail_metadata_required'?{native_requests:j.ids.filter(id=>!j.seen.has(id)).map(id=>({tool:'gmail_read_email',arguments:{message_id:id,format:'metadata'}}))}:{}),
      ...(j.context?{source_state:j.context.state,message_count:j.context.messages.length,source_gaps:j.context.gaps,source_digest:j.context.digest}:{}),
      source_reads:j.state==='contact_scope_in_progress'?'in_progress':'native_scope_checked',external_writes:0};
  }
  finish(j,state){
    const payload={account_ref_digest:j.accountRef,account_brief_digest:j.accountDigest,state,messages:structuredClone(j.messages),gaps:[...new Set(j.gaps)],lookback_days:180,message_limit:25};
    j.context={...payload,digest:hash(payload)};j.state='ready';
  }
  accept({ownerRef,ref,sourceStatus,searchResult,messages}){
    const j=structuredClone(this.job(ownerRef,ref));
    if(j.state==='gmail_search_required'){
      if(!['ok','unavailable','timed_out'].includes(sourceStatus))stop('GMAIL_SOURCE_STATUS_REQUIRED','Record the actual native Gmail search outcome.');
      if(sourceStatus!=='ok'){j.gaps.push('The Gmail metadata search did not complete: '+sourceStatus+'.');this.finish(j,sourceStatus);this.jobs.set(ref,j);return this.poll({ownerRef,ref});}
      const ids=searchResult?.message_ids??searchResult?.messages?.map(m=>m.id);
      if(!Array.isArray(ids)||ids.length>25||ids.some(id=>typeof id!=='string'||!id||id.length>200)||new Set(ids).size!==ids.length)
        stop('GMAIL_METADATA_RESULT_INVALID','Use the exact capped Gmail message-ID search result.');
      j.ids=ids;
      if(searchResult.next_page_token||searchResult.nextPageToken||ids.length===25)j.gaps.push('The Gmail read is capped at 25 recent matching messages; additional matching messages may exist.');
      if(ids.length)j.state='gmail_metadata_required';else this.finish(j,'checked');
    }else if(j.state==='gmail_metadata_required'){
      if(!Array.isArray(messages)||!messages.length||messages.length>25)stop('GMAIL_METADATA_RESULT_REQUIRED','Return the requested metadata message results, including actual failures.');
      for(const item of messages){
        if(!j.ids.includes(item.message_id)||j.seen.has(item.message_id))stop('GMAIL_METADATA_ID_MISMATCH','Use each requested message result once.');
        if(!['ok','unavailable','timed_out'].includes(item.source_status))stop('GMAIL_SOURCE_STATUS_REQUIRED','Record each metadata read outcome.');
        if(item.source_status!=='ok'){j.gaps.push('A requested email preview could not be read: '+item.source_status+'.');j.seen.set(item.message_id,item.source_status);continue;}
        const m=item.result;
        if(m?.id!==item.message_id||m.raw||containsBody(m.payload))
          stop('GMAIL_METADATA_ONLY_REQUIRED','Use the requested metadata representation, never message bodies or raw MIME.');
        const headers=m.payload?.headers;
        if(!Array.isArray(headers))stop('GMAIL_HEADERS_REQUIRED','Use the provider-returned metadata headers.');
        const header=name=>headers.filter(h=>h.name?.toLowerCase()===name).map(h=>h.value||'').join('; ');
        const parties=(header('from')+' '+header('to')).toLowerCase().match(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/g)||[];
        if(!parties.some(p=>j.addresses.includes(p.replace(/^\s+|\s+$/g,'')))){
          j.gaps.push('One returned email preview did not match a verified selected-account contact and was excluded.');j.seen.set(item.message_id,'unmatched');continue;
        }
        const stamp=Number(m.internal_date||m.internalDate)||Date.parse(header('date')),parsedDate=new Date(stamp),date=Number.isFinite(parsedDate.getTime())&&stamp>0?parsedDate.toISOString().slice(0,10):null;
        const details={subject:header('subject')||'Subject not provided',from:header('from'),to:header('to'),preview:typeof m.snippet==='string'?m.snippet:'No preview returned'};
        j.messages.push({sourceRef:'email:'+hash({id:m.id,details}),date,kind:'Email preview',summary:details.subject,details,
          grounding:'Gmail metadata excerpt; this is not a full thread review or confirmation of commitments.'});
        j.seen.set(item.message_id,'checked');
      }
      if(j.seen.size===j.ids.length)this.finish(j,j.gaps.some(g=>/could not be read|excluded/.test(g))?'partial':'checked');
    }else stop('GMAIL_CONTEXT_SEQUENCE','Continue the current native email-context step; do not submit an unrelated result.');
    this.jobs.set(ref,j);
    return this.poll({ownerRef,ref});
  }
  result({ownerRef,briefRef}){
    this.prune();const brief=this.readBrief({ownerRef,ref:briefRef});finishedBrief(brief);
    const found=[...this.jobs.values()].find(j=>j.ownerRef===ownerRef&&j.briefRef===briefRef&&j.accountDigest===brief.account_intelligence_receipt?.content_digest&&j.context);
    return found?structuredClone(found.context):null;
  }
}

export const sharedPresentationEmailTools=[
  {name:'beta_start_shared_presentation_email_context',description:'Start selected-account email context using the finished native brief and rechecked native contact scope. Returns exact Gmail metadata requests for the existing desktop connection; no bodies or external writes.',inputSchema:{type:'object',properties:{account_brief_ref:{type:'string'}},required:['account_brief_ref'],additionalProperties:false}},
  {name:'beta_continue_shared_presentation_email_context',description:'Continue the same owner-bound account email context. Execute only the returned existing Gmail search/read requests with metadata format; record actual unavailable or timed-out results.',inputSchema:{type:'object',properties:{email_context_ref:{type:'string'},wait_seconds:{type:'number',minimum:0,maximum:20}},required:['email_context_ref'],additionalProperties:false}},
  {name:'beta_accept_shared_presentation_email_result',description:'Bind actual desktop Gmail metadata results to the same selected-account context. Rejects bodies, unrelated message IDs and unmatched contacts. Retains visible gaps and caps; no external write.',inputSchema:{type:'object',properties:{email_context_ref:{type:'string'},source_status:{type:'string',enum:['ok','unavailable','timed_out']},search_result:{type:'object'},messages:{type:'array',maxItems:25,items:{type:'object'}}},required:['email_context_ref'],additionalProperties:false}},
];
