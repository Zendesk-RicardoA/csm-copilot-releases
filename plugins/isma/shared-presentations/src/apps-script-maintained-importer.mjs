import {createHash} from 'node:crypto';
import {fingerprintMaintainedSlide} from './maintained-library.mjs';
import nativeContract from './native-contract-runtime.mjs';

const isString=value=>typeof value==='string'&&value.trim().length>0;
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};

function revisionTime(value){
  const timestamp=typeof value==='string'?Date.parse(value):NaN;
  if(!Number.isFinite(timestamp))
    fail('MAINTAINED_SOURCE_CHANGED','Read the source library’s exact modification time before importing.');
  return new Date(timestamp).toISOString();
}

function runnerFingerprint(page){
  const resource={...page};
  delete resource.commentsViewMode;
  return `sha256:${createHash('sha256').update(nativeContract.canonicalSourceJson(resource)).digest('hex')}`;
}

function insertionOrder(slides){
  const byAnchor=new Map();
  for(const slide of slides){
    if(!byAnchor.has(slide.afterSlideId))byAnchor.set(slide.afterSlideId,[]);
    byAnchor.get(slide.afterSlideId).push(slide);
  }
  // Each legacy insertion goes immediately after the same phase anchor.
  return [...byAnchor.values()].flatMap(group=>group.reverse());
}

// The desktop callback delivers the minimal request privately and resolves only
// after confirming that the runner consumed that request.
export function createAppsScriptMaintainedImporter({client,submitPrivateRequest}){
  if(typeof client?.getLibraryVersion!=='function'||typeof client?.getLibrarySlide!=='function'
    ||typeof client?.assertPrivatePresentation!=='function'||typeof submitPrivateRequest!=='function')
    fail('MAINTAINED_IMPORT_HOST_REQUIRED','Connect the native Slides client and private maintained slide runner.');

  return async function importSlides({presentationId,action,operationKey}){
    const sourceId=action?.sourcePresentationId;
    if(!isString(presentationId)||!isString(sourceId)||sourceId===presentationId
      ||typeof operationKey!=='string'||!/^[a-f0-9]{64}$/.test(operationKey)||!Array.isArray(action.slides)
      ||!action.slides.length||action.slides.length>20)
      fail('MAINTAINED_IMPORT_REQUEST_INVALID','Use a private draft and an exact selection of up to 20 reviewed slides.');
    const sourceRevision=revisionTime(action.sourceModifiedAt);
    const assertSourceVersion=async()=>{
      const current=await client.getLibraryVersion(sourceId);
      if((current?.revisionId??null)!==(action.sourceRevisionId??null)
        ||revisionTime(current?.modifiedAt)!==sourceRevision)
        fail('MAINTAINED_SOURCE_CHANGED','The source library changed after review. Read and review the current slide.');
    };

    if(action.slides.some(slide=>!isString(slide?.slideId)||!isString(slide.afterSlideId)
      ||!Number.isInteger(slide.phase)||slide.phase<1||slide.phase>4))
      fail('MAINTAINED_ANCHOR_REQUIRED','Bind each selected source slide to its reviewed destination phase.');
    const selections=[...action.slides].sort((a,b)=>(a.selectionOrder??0)-(b.selectionOrder??0));
    await client.assertPrivatePresentation(presentationId);
    await assertSourceVersion();
    const slides=await Promise.all(selections.map(async slide=>{
      const page=await client.getLibrarySlide(sourceId,slide.slideId);
      if(page?.objectId!==slide.slideId||fingerprintMaintainedSlide({...page,pageElements:page.pageElements??[]})!==slide.fingerprint)
        fail('MAINTAINED_SOURCE_CHANGED','The native slide differs from the exact slide reviewed for this plan.');
      return {sourcePresentationId:sourceId,sourceSlideId:slide.slideId,sourceRevision,
        sourceFingerprint:runnerFingerprint(page),afterSlideId:slide.afterSlideId,
        phase:String(slide.phase),selectionReason:'Reviewed maintained library selection.'};
    }));
    await assertSourceVersion();
    await client.assertPrivatePresentation(presentationId);
    const result=await submitPrivateRequest({operationId:operationKey,destinationPresentationId:presentationId,
      slides:insertionOrder(slides)});
    if(result?.consumed!==true)
      fail('MAINTAINED_IMPORT_RECONCILE','Check the private draft and runner request before retrying the import.');
    return result;
  };
}
