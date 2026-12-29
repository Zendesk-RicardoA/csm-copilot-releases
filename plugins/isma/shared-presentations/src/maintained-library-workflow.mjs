// Desktop-only controller. Raw Google pages and approval receipts stay in this process.
import {
  searchMaintainedLibrary, publicMaintainedSearch, prepareMaintainedReview,
  publicMaintainedReview, approveMaintainedReview, recheckMaintainedReview,
} from './maintained-library.mjs';
import {prepareMaintainedImport,finishMaintainedImport,reconcileMaintainedImport} from './maintained-import.mjs';
import {deckLocale as normalizeDeckLocale} from './deck-language.mjs';

const fail=(code,message)=>{throw Object.assign(new Error(message),{code,status:409});};
const readbackFaults=new Set(['MAINTAINED_GOOGLE_READ_FAILED','MAINTAINED_GOOGLE_READ_TRANSIENT',
  'MAINTAINED_GOOGLE_WRITE_UNCONFIRMED','MAINTAINED_IMPORT_RECONCILE']);
const comparableLocale=value=>typeof value==='string'?value.toLowerCase():null;

export function createMaintainedLibraryWorkflow({sources,phases,client,journal,resolveLocalization,localizeSlides,deckLocale}) {
  let targetLanguage=deckLocale==null?null:normalizeDeckLocale(deckLocale);
  let targetLocale=comparableLocale(targetLanguage);
  const matchesTarget=candidate=>{
    const sourceLocale=comparableLocale(candidate.sourceLanguage);
    return sourceLocale===targetLocale||!!sourceLocale&&!sourceLocale.includes('-')&&targetLocale?.split('-')[0]===sourceLocale;
  };
  let search,review,approval,pending,finished,busy=false,reconciling=false;
  async function change(callback) {
    if(busy)fail('MAINTAINED_OPERATION_BUSY','Wait for the current library step to finish.');
    busy=true;
    try{return await callback();}finally{busy=false;}
  }
  function assertEditable() {
    if(pending||finished)fail('MAINTAINED_IMPORT_STARTED','Complete the existing private draft operation before changing the slide selection.');
  }
  function requireApproval(baseRevision) {
    if(!approval||approval.baseRevision!==baseRevision)
      fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Review and approve the maintained slides for this deck version first.');
    return approval;
  }
  function publicCandidates() {
    if(!search)return null;
    const candidates=publicMaintainedSearch(search);
    if(targetLocale)candidates.sort((a,b)=>a.phase-b.phase||Number(matchesTarget(b))-Number(matchesTarget(a)));
    return candidates;
  }
  async function localizationFor(candidate) {
    if(!targetLocale)return resolveLocalization?.(candidate);
    if(matchesTarget(candidate))return null;
    const localization=await resolveLocalization?.(candidate,{targetLanguage});
    if(comparableLocale(localization?.targetLanguage)!==targetLocale)
      fail('MAINTAINED_LANGUAGE_MISMATCH',`The selected slide uses ${candidate.sourceLanguage}. Choose a source in ${targetLanguage} or provide a translation to review.`);
    return localization;
  }
  const snapshots=()=>({
    candidates:publicCandidates(),
    review:review?publicMaintainedReview(approval||review):null,
  });
  return {
    snapshot:snapshots,
    bindDeckLocale(locale){
      assertEditable();
      const language=normalizeDeckLocale(locale),next=comparableLocale(language);
      if(targetLocale&&targetLocale!==next)
        fail('MAINTAINED_LANGUAGE_MISMATCH','Use the same language for the deck and maintained slide selection.');
      if(!targetLocale){targetLocale=next;targetLanguage=language;review=approval=null;}
    },
    invalidate(){
      assertEditable();
      if(busy)fail('MAINTAINED_OPERATION_BUSY','Wait for the current library step to finish.');
      review=approval=null;
    },
    search:()=>change(async()=>{
      assertEditable();
      search=await searchMaintainedLibrary({sources,phases,client});
      review=approval=null;
      return snapshots();
    }),
    review:({baseRevision,choices,emptyReason}={})=>change(async()=>{
      assertEditable();
      if(!search||!Array.isArray(choices))fail('MAINTAINED_SEARCH_REQUIRED','Search the maintained library before reviewing a selection.');
      const selections=await Promise.all(choices.map(async ({candidateRef,reason})=>{
        const candidate=search.candidates.find(item=>item.candidateRef===candidateRef);
        if(!candidate)fail('MAINTAINED_SELECTION_INVALID','Choose a slide returned by this search.');
        const localization=await localizationFor(candidate);
        return {...candidate,reason,...(localization?{localization}:{})};
      }));
      review=await prepareMaintainedReview({search,selections,client,baseRevision,emptyReason});
      approval=null;
      return snapshots();
    }),
    approve:({baseRevision,reviewDigest,confirmed}={})=>change(async()=>{
      assertEditable();
      if(!confirmed||review?.baseRevision!==baseRevision)
        fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Approve the current reviewed slide selection, including its placement and wording.');
      approval=approveMaintainedReview({review,approvedDigest:reviewDigest});
      return snapshots();
    }),
    approvalDigest:baseRevision=>requireApproval(baseRevision).reviewDigest,
    checkCurrent:baseRevision=>recheckMaintainedReview({approval:requireApproval(baseRevision),client,baseRevision}),
    prepareImport:({baseRevision,presentationId,phaseAnchors}={})=>change(async()=>{
      const verified=await recheckMaintainedReview({approval:requireApproval(baseRevision),client,baseRevision});
      if(pending){
        const {destination}=pending;
        const anchors=Object.entries(phaseAnchors??{});
        if(destination.presentationId!==presentationId||anchors.length!==Object.keys(destination.phaseAnchors).length
          ||anchors.some(([phase,anchor])=>destination.phaseAnchors[phase]!==anchor))
          fail('MAINTAINED_IMPORT_STARTED','Finish the existing private draft operation before changing the slide placement.');
        return {actions:pending.actions,reviewDigest:verified.reviewDigest};
      }
      if(finished)fail('MAINTAINED_IMPORT_STARTED','This private draft already has a verified maintained selection.');
      if(!verified.selections.length){
        finished={status:'no_slides_selected',insertedCount:0,reviewDigest:verified.reviewDigest};
        return {actions:[],reviewDigest:verified.reviewDigest};
      }
      if(targetLocale&&verified.selections.some(selection=>selection.localization)&&typeof localizeSlides!=='function')
        fail('MAINTAINED_LOCALIZATION_REQUIRED','Connect the approved native translation step before importing this slide.');
      pending=await prepareMaintainedImport({
        approval:verified,destination:{presentationId,phaseAnchors},client,journal,
      });
      return {actions:pending.actions,reviewDigest:verified.reviewDigest};
    }),
    finishImport:()=>change(async()=>{
      if(finished)return finished;
      if(!pending)fail('MAINTAINED_IMPORT_REQUIRED','Prepare the reviewed imports before finishing the private draft.');
      const reconcile=()=>reconcileMaintainedImport({prepared:pending,client,journal,
        verifyLocalizedSlide:async({approvedSelection,sourceSlide,renderedSlide})=>{
          const localization=await localizeSlides?.({approvedSelection,sourceSlide,importedSlide:sourceSlide});
          return localization?.verify(renderedSlide)??false;
        },
      });
      let result;
      if(reconciling)result=await reconcile();
      else {
        await recheckMaintainedReview({approval,client,baseRevision:approval.baseRevision});
        try{result=await finishMaintainedImport({prepared:pending,client,journal,localizeSlides});}
        catch(error){
          if(error?.maintainedImportStage!=='finalizing')throw error;
          // A later explicit retry must still be read-only even when the
          // first failure is one we must surface immediately, such as auth.
          reconciling=true;
          const unknownWrite=error?.maintainedImportOperation==='batch'&&!error.code;
          if(!(unknownWrite||readbackFaults.has(error.code)))throw error;
          // Reconciliation reads only. An unknown provider result may already have applied the batch.
          result=await reconcile();
        }
      }
      finished={...result,reviewDigest:approval.reviewDigest};
      pending=null;
      return finished;
    }),
  };
}

