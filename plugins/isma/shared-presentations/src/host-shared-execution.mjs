// Runs only in the desktop host with its existing tools. No downloaded request lists.
import {createHash} from 'node:crypto';
import {runNativeGoogleDraft} from './desktop-google-writer.mjs';
import {createGoogleConnectorClient,createGoogleMaintainedClient} from './google-connector-client.mjs';
import {createAppsScriptMaintainedImporter} from './apps-script-maintained-importer.mjs';
import {createAppsScriptRequestSubmitter} from './apps-script-request-submitter.mjs';
import {startLocalPresentationReview} from './local-presentation-review.mjs';
import {createLocalPrivateExport} from './private-presentation-export.mjs';
import {assembleRenewalTemplate,prepareRenewalTemplate,prepareRenewalSharedLibrary,RENEWAL_TEMPLATE_ROLES} from './renewal-template-assembly.mjs';
import {deckLanguage} from './deck-language.mjs';

// The loopback pilot is enabled only with the connected desktop host. Hosted
// previews and the installed ISMA package keep their existing entry points.
export function createAppFoundryPrivateDraftExporter({
  tools,journal,importSlides,appsScriptCopier=false,assertCopierReady,renewalTemplateId,renewalLibrarySources,translateAndVerify,folderId,actorRef,onProgress,now,
}) {
  if(!tools||!journal?.exclusive||!folderId||!actorRef)
    throw Object.assign(new Error('Connect the private Google Slides writer and approved native slide importer.'),{
      code:'PRIVATE_EXPORT_HOST_REQUIRED',
    });
  const client=createGoogleConnectorClient(tools);
  const maintainedClient=createGoogleMaintainedClient(tools);
  return async job=>{
    if(appsScriptCopier&&!importSlides&&job.maintainedLibrary){
      const reviewed=await job.maintainedLibrary.checkCurrent(job.plan.contentDigest);
      if(reviewed.selections.length){
        if(typeof assertCopierReady!=='function')
          throw Object.assign(new Error('Start the private Apps Script copier before exporting reviewed library slides.'),{
            code:'PRIVATE_COPIER_NOT_READY',
          });
        await assertCopierReady();
      }
    }
    const progress=value=>{onProgress?.(value);job.onProgress?.(value);};
    const importer=importSlides??(appsScriptCopier?createAppsScriptMaintainedImporter({
      client:maintainedClient,
      submitPrivateRequest:createAppsScriptRequestSubmitter({tools,folderId,onProgress:progress}),
    }):undefined);
    const {plan,authorization}=job;
    const renewal=plan.expected.roles.includes('progress');
    const translated=!!plan.deckLocale&&deckLanguage(plan.deckLocale)!=='en';
    if(translated&&typeof translateAndVerify!=='function')
      throw Object.assign(new Error('Connect the Fast slide translation and review workflow before exporting this language.'),{code:'DECK_TRANSLATION_REQUIRED'});
    if(renewal&&(plan.expected.roles.length!==RENEWAL_TEMPLATE_ROLES.length
      ||!RENEWAL_TEMPLATE_ROLES.every((role,index)=>role===plan.expected.roles[index])))
      throw Object.assign(new Error('Review the renewal deck with Peer comparison immediately after Progress.'),{code:'RENEWAL_TEMPLATE_ASSEMBLY_REQUIRED'});
    if(renewal&&(!importer||(!renewalTemplateId&&!renewalLibrarySources)))
      throw Object.assign(new Error('Connect the exact shared renewal source and private native copier.'),{code:'RENEWAL_TEMPLATE_ASSEMBLY_REQUIRED'});
    if(renewal&&renewalLibrarySources&&renewalTemplateId)
      throw Object.assign(new Error('Choose the approved shared-library route or the shared renewal deck.'),{code:'RENEWAL_TEMPLATE_ASSEMBLY_REQUIRED'});
    const exportDraft=createLocalPrivateExport({client,journal,importSlides:importer,folderId,actorRef,onProgress:progress,now});
    if(!renewal&&!translated)return exportDraft(job);
    const assertCurrent=()=>{
      if(authorization.expiresAt<=(now??Date.now)())
        throw Object.assign(new Error('Review the exact private deck again before writing.'),{code:'DRAFT_AUTHORIZATION_REQUIRED'});
    };
    const deliveryKey=createHash('sha256').update(JSON.stringify([
      plan.contentDigest,authorization.authorizedAt,actorRef,folderId,
    ])).digest('hex');
    return journal.exclusive('delivery-'+deliveryKey,async entry=>{
      assertCurrent();
      const template=!renewal?null:renewalLibrarySources
        ?await prepareRenewalSharedLibrary({client:maintainedClient,sources:renewalLibrarySources})
        :await prepareRenewalTemplate({client:maintainedClient,sourceId:renewalTemplateId});
      if(renewal&&appsScriptCopier&&!importSlides){
        if(typeof assertCopierReady!=='function')throw new Error('Start the approved private native copier.');
        await assertCopierReady();
      }
      const templateDigest=template?createHash('sha256').update(JSON.stringify(template)).digest('hex'):null;
      let state=await entry.read();
      if(state&&state.templateDigest!==templateDigest)throw new Error('Review the renewal source slides again. Their source revision changed.');
      if(!state?.draft){
        state={templateDigest,draft:await exportDraft(job)};
        await entry.write(state);
      }
      const {draft}=state;
      const assemblyEntry={read:async()=>state.assembly,write:async assembly=>{state.assembly=assembly;await entry.write(state);}};
      const expected=template?await assembleRenewalTemplate({client:maintainedClient,
        importSlides:async args=>{assertCurrent();return importer(args);},template,plan,presentationId:draft.presentationId,
        operationKey:deliveryKey,entry:assemblyEntry,assertCurrent}):{slideIds:plan.slideIds};
      if(translated&&!state.translation){
        if(state.translationPending)throw new Error('Reconcile the previous translation before writing again.');
        assertCurrent();
        state.translationPending=true;
        await entry.write(state);
        progress({stage:'translation'});
        const receipt=await translateAndVerify({presentationId:draft.presentationId,locale:plan.deckLocale,
          slideIds:expected.slideIds,revisionId:expected.revisionId,contentDigest:plan.contentDigest});
        if(receipt?.visibleTextVerified!==true||receipt.linksVerified!==true||receipt.figuresVerified!==true||receipt.fitVerified!==true
          ||receipt.presentationId!==draft.presentationId||receipt.locale!==plan.deckLocale||receipt.contentDigest!==plan.contentDigest||!receipt.revisionId)
          throw Object.assign(new Error('Complete the translation readback and targeted fit checks before delivery.'),{code:'DECK_TRANSLATION_UNVERIFIED'});
        state.translation=receipt;
        delete state.translationPending;
        await entry.write(state);
      }
      const final=await maintainedClient.readPresentation(draft.presentationId);
      await maintainedClient.assertPrivatePresentation(draft.presentationId);
      if(JSON.stringify(final.slides.map(slide=>slide.objectId))!==JSON.stringify(expected.slideIds)
        ||translated&&final.revisionId!==state.translation.revisionId)
        throw new Error('The deck changed after its final review. Verify the current version before delivery.');
      return {...draft,proof:{...draft.proof,slides:final.slides.length},...(translated?{translation:state.translation}:{})};
    });
  };
}

export function startLocalPrivatePresentationReview({
  tools,journal,importSlides,appsScriptCopier,assertCopierReady,renewalTemplateId,renewalLibrarySources,translateAndVerify,folderId,actorRef,onProgress,...reviewOptions
}) {
  const exportPrivateDraft=createAppFoundryPrivateDraftExporter({
    tools,journal,importSlides,appsScriptCopier,assertCopierReady,renewalTemplateId,renewalLibrarySources,translateAndVerify,folderId,actorRef,onProgress,now:reviewOptions.now,
  });
  return startLocalPresentationReview({...reviewOptions,exportPrivateDraft});
}
const unwrap=result=>{if(result.isError)throw new Error('The private native build journal rejected this operation.');return result.structuredContent||JSON.parse(result.content.find(c=>c.type==='text').text);};
export async function executeSharedPresentation({execution,tools,onProgress,maintainedLibrary,importSlides,phaseAnchors,renewalTemplateId,appsScriptCopier=false,assertCopierReady}) {
  if(execution?.status!=='draft_action_pending'||!execution.native_plan||!execution.authorization)throw new Error('Use the current ISMA-claimed native execution plan.');
  const libraryDigest=execution.authorization.libraryDigest;
  if(libraryDigest){
    if(!maintainedLibrary||typeof importSlides!=='function'||!phaseAnchors
      ||maintainedLibrary.approvalDigest(execution.native_plan.contentDigest)!==libraryDigest)
      throw new Error('Use the approved maintained-slide review and native Google Slides import connection.');
    await maintainedLibrary.checkCurrent(execution.native_plan.contentDigest);
  }
  const base={review_ref:execution.review_ref,draft_request_ref:execution.draft_request_ref};
  const control=async(operation,args={})=>unwrap(await tools.mcp__isma__beta_shared_presentation_build_journal({...base,operation,...args}));
  const journal={exclusive:async(key,fn)=>{
    if(key!==execution.authorization.jobKey)throw new Error('The native job scope changed.');
    const lease=await control('lock');
    try{return await fn({read:async()=>(await control('read',{lease_token:lease.lease_token})).state,
      write:async state=>{await control('write',{lease_token:lease.lease_token,state});}});}
    finally{await control('unlock',{lease_token:lease.lease_token});}
  }};
  const {native_plan:plan,authorization}=execution;
  const client=createGoogleConnectorClient(tools);
  if(plan.expected.roles.includes('progress')){
    if(plan.expected.roles.join('|')!==RENEWAL_TEMPLATE_ROLES.join('|'))
      throw new Error('Review all four Renewal Prep slides before creating a draft.');
    if(typeof importSlides!=='function'&&!(appsScriptCopier&&typeof assertCopierReady==='function'))
      throw new Error('Connect and verify the owner-only renewal slide copier before creating a draft.');
    const maintainedClient=createGoogleMaintainedClient(tools);
    const template=await prepareRenewalTemplate({client:maintainedClient,sourceId:renewalTemplateId});
    if(!importSlides)await assertCopierReady();
    const copier=importSlides??createAppsScriptMaintainedImporter({client:maintainedClient,
      submitPrivateRequest:createAppsScriptRequestSubmitter({tools,folderId:authorization.folderId,onProgress})});
    const templateDigest=createHash('sha256').update(JSON.stringify(template)).digest('hex');
    const withRenewalLease=async fn=>{
      const {lease_token}=await control('lock');
      const run=(operation,args={})=>control(operation,{lease_token,...args});
      try{return await fn(run);}finally{await run('unlock');}
    };
    const previous=await withRenewalLease(async run=>(await run('read_renewal')).state);
    if(!previous)await runNativeGoogleDraft({plan,authorization,client,journal,onProgress});
    return withRenewalLease(async run=>{
      const {state:generated}=await run('read');
      const {state:saved}=await run('read_renewal');
      if(generated?.status!=='complete'||!generated.presentationId)
        throw new Error('Verify the generated slides in the existing private draft before adding shared pages.');
      if(saved&&saved.templateDigest!==templateDigest)
        throw new Error('The approved shared renewal source changed. Reconcile this draft before continuing.');
      const assertCurrent=()=>{
        if(authorization.expiresAt<=Date.now())throw new Error('The private draft authorization expired.');
      };
      assertCurrent();
      const entry={read:async()=>(await run('read_renewal')).state?.assembly??null,
        write:async assembly=>run('write_renewal',{state:{templateDigest,assembly}})};
      const completed=await assembleRenewalTemplate({client:maintainedClient,importSlides:copier,template,plan,
        presentationId:generated.presentationId,operationKey:authorization.jobKey,entry,assertCurrent});
      return {...generated,proof:{...generated.proof,slides:completed.slideIds.length}};
    });
  }
  const result=await runNativeGoogleDraft({plan,authorization,client,journal,onProgress});
  if(!libraryDigest)return result;
  const approved=await maintainedLibrary.prepareImport({
    baseRevision:execution.native_plan.contentDigest,presentationId:result.presentationId,phaseAnchors,
  });
  for(const action of approved.actions)await importSlides({presentationId:result.presentationId,action});
  const maintained=await maintainedLibrary.finishImport();
  return {...result,maintained};

}
