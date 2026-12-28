import {createHash} from 'node:crypto';
import {runNativeGoogleDraft} from './desktop-google-writer.mjs';

const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const keyOf=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The private review supplies the claim. The desktop supplies its authenticated
// Google client, journal, and a native slide-copy operation.
export async function runPrivatePresentationExport({
  plan,authorization,client,journal,maintainedLibrary,importSlides,phaseAnchors,onProgress=()=>{},now=Date.now,
}) {
  const {jobKey,libraryDigest,actorRef,folderId}=authorization??{};
  function assertAuthorized() {
    if(!plan?.contentDigest||authorization?.explicit!==true||!jobKey||!actorRef||!folderId
      ||authorization.contentDigest!==plan.contentDigest||!Number.isFinite(authorization.expiresAt)
      ||authorization.expiresAt<=now())
      fail('DRAFT_AUTHORIZATION_REQUIRED','Authorize this exact deck and its private Google Drive destination.');
  }
  assertAuthorized();
  if(!journal?.exclusive)fail('HOST_CONNECTION_REQUIRED','Connect the private desktop export journal.');
  if(maintainedLibrary){
    if(!libraryDigest||maintainedLibrary.approvalDigest(plan.contentDigest)!==libraryDigest)
      fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Approve the current maintained slide selection.');
  }else if(libraryDigest)fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Connect the approved maintained slides.');
  const draftUrl=base=>base.proof?.url??'https://docs.google.com/presentation/d/'+base.presentationId+'/edit';
  if(!maintainedLibrary){
    const base=await runNativeGoogleDraft({plan,authorization,client,journal,onProgress,now});
    return {...base,url:draftUrl(base)};
  }
  if(typeof importSlides!=='function'||!phaseAnchors)
    fail('MAINTAINED_IMPORT_HOST_REQUIRED','Connect the native slide copier and bind the reviewed placement.');

  const scope=keyOf([jobKey,actorRef,folderId,plan.contentDigest,plan.designDigest,libraryDigest,phaseAnchors]);
  return journal.exclusive('private-presentation-export-'+keyOf(jobKey),async entry=>{
    const saved=await entry.read()??{scope,copied:0};
    if(saved.scope!==scope)fail('EXPORT_SCOPE_CHANGED','This export belongs to a different approved review.');
    await maintainedLibrary.checkCurrent(plan.contentDigest);
    if(!saved.base){
      // Base verification checks only generated pages, so it must run before
      // any library pages are added. Keep this receipt to resume the same deck.
      saved.base=await runNativeGoogleDraft({
        plan,authorization,client,journal,now,
        onProgress:progress=>{if(progress.stage!=='complete')onProgress(progress);},
      });
      await entry.write(saved);
    }
    const {presentationId}=saved.base;
    const finish=async ()=>{
      assertAuthorized();
      const maintained=await maintainedLibrary.finishImport();
      if(maintained.reviewDigest!==libraryDigest)
        fail('MAINTAINED_IMPORT_UNVERIFIED','The completed import does not match the reviewed selection.');
      saved.verified=true;
      delete saved.inFlight;
      await entry.write(saved);
      onProgress({stage:'complete'});
      return {...saved.base,maintained,url:draftUrl(saved.base)};
    };
    if(saved.verified)return finish();
    if(saved.inFlight!==undefined){
      // The copy may have succeeded before its response was lost. Finish by
      // checking the native result. Never submit the same copy again blindly.
      return finish();
    }
    const {actions}=await maintainedLibrary.prepareImport({baseRevision:plan.contentDigest,presentationId,phaseAnchors});
    for(let i=saved.copied;i<actions.length;i++){
      assertAuthorized();
      saved.inFlight=i;
      await entry.write(saved);
      const action=actions[i];
      onProgress({stage:'maintained_import',completed:i,total:actions.length});
      await importSlides({presentationId,action,operationKey:keyOf([scope,i])});
      delete saved.inFlight;
      saved.copied=i+1;
      await entry.write(saved);
    }
    assertAuthorized();
    return finish();
  });
}

export function createLocalPrivateExport({client,journal,importSlides,folderId,actorRef,onProgress,now=Date.now}) {
  return ({plan,authorization,maintainedLibrary,phaseAnchors})=>runPrivatePresentationExport({
    plan,client,journal,importSlides,maintainedLibrary,phaseAnchors,onProgress,now,
    // These values come from the loopback host, never from browser form data.
    authorization:{...authorization,explicit:true,folderId,actorRef,
      jobKey:keyOf([actorRef,folderId,authorization.contentDigest,authorization.libraryDigest,authorization.authorizedAt])},
  });
}
