// Desktop only. The caller uses the authenticated Slides host to import the
// listed native pages. This module never opens an external connection itself.
import {createHash} from 'node:crypto';
import {fingerprintMaintainedSlide} from './maintained-library.mjs';
import {digest} from './review.mjs';

const idProperties=new Set([
  'objectId','pageObjectId','presentationId','sourcePresentationId','sourceSlideObjectId',
  'parentObjectId','layoutObjectId','masterObjectId','listId','speakerNotesObjectId',
]);
const unstableProperties=new Set(['thumbnailUrl','contentUrl','commentsViewMode']);
const localizationOperations=new Set([
  'deleteText','insertText','updateTextStyle','updateParagraphStyle',
  'updatePageElementTransform','updateShapeProperties','updatePageElementAltText',
]);
const isString=value=>typeof value==='string'&&value.trim().length>0;
const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};

function canonical(value,omit=new Set()){
  if(Array.isArray(value))return value.map(item=>canonical(item,omit));
  if(!isRecord(value))return value;
  return Object.fromEntries(Object.keys(value).sort()
    .filter(key=>!omit.has(key)&&value[key]!==null&&value[key]!==undefined)
    .map(key=>[key,canonical(value[key],omit)]));
}

const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function speakerNotes(slide){
  const notes=slide.slideProperties?.notesPage;
  const speakerId=notes?.notesProperties?.speakerNotesObjectId;
  return notes?.pageElements?.find(element=>element.objectId===speakerId)
    ?.shape?.text?.textElements?.map(element=>element.textRun?.content??'').join('').trimEnd()??'';
}

// Imported pages have provider-issued object, theme, and notes IDs. Preserve
// visual and textual properties, element order, links, notes, and native
// media presence while ignoring IDs and temporary provider image URLs.
export function maintainedPageDigest(slide){
  if(!Array.isArray(slide?.pageElements)||!slide.pageElements.length)
    fail('MAINTAINED_PAGE_REQUIRED','Read the complete native slide before checking the imported page.');
  const nativeProperties=new Set([...idProperties,...unstableProperties,'sourceUrl','linkingMode']);
  return hash({
    pageElements:canonical(slide.pageElements,nativeProperties),
    pageProperties:canonical(slide.pageProperties??{},nativeProperties),
    speakerNotes:speakerNotes(slide),
    skipped:slide.slideProperties?.isSkipped===true,
  });
}

function readSnapshot(presentation){
  if(!Array.isArray(presentation?.slides)||!presentation.slides.length||!isString(presentation.revisionId))
    fail('MAINTAINED_DESTINATION_READ_REQUIRED','Read the complete destination deck and its current revision.');
  const slides=presentation.slides.map(slide=>{
    if(!isString(slide?.objectId))
      fail('MAINTAINED_DESTINATION_READ_REQUIRED','The destination read must identify every native slide.');
    return {slideId:slide.objectId,digest:hash(canonical(slide,unstableProperties))};
  });
  if(new Set(slides.map(slide=>slide.slideId)).size!==slides.length)
    fail('MAINTAINED_DESTINATION_READ_REQUIRED','The destination read must identify every native slide once.');
  return {revisionId:presentation.revisionId,slides};
}

function requireHost(client,journal,{write=false}={}){
  if(typeof client?.assertPrivatePresentation!=='function'||typeof client?.readPresentation!=='function'
    ||(write&&typeof client?.batch!=='function')||typeof journal?.exclusive!=='function')
    fail('MAINTAINED_IMPORT_HOST_REQUIRED','Connect the private native Slides host and its exclusive import journal.');
}

function validateApproval(approval){
  if(!isString(approval?.reviewDigest)||approval.approvedDigest!==approval.reviewDigest
    ||!Array.isArray(approval.selections)||!approval.selections.length)
    fail('MAINTAINED_APPROVAL_REQUIRED','Approve the exact maintained slide selections before importing them.');
  for(const selection of approval.selections){
    const source=selection?.source;
    if(!isString(source?.presentationId)||!isString(source.slideId)||!isString(source.title)
      ||!isString(source.fingerprint)||!Number.isFinite(Date.parse(source.modifiedAt))
      ||(source.revisionId!==null&&!isString(source.revisionId))||!Number.isInteger(source.slideNumber)
      ||source.slideNumber<1||selection.slide?.objectId!==source.slideId
      ||!Number.isInteger(selection.phase)||selection.phase<1||selection.phase>4)
      fail('MAINTAINED_SOURCE_REQUIRED','A reviewed selection is missing its exact native source, revision, or phase.');
    if(fingerprintMaintainedSlide(selection.slide)!==source.fingerprint)
      fail('MAINTAINED_SOURCE_CHANGED','The source page differs from the selection reviewed for this plan.');
  }
  const exact=digest({baseRevision:approval.baseRevision,emptyReason:approval.emptyReason??null,
    selections:approval.selections.map(({source,phase,anchor,reason,localization})=>
      ({source,phase,anchor,reason,localization}))});
  if(exact!==approval.approvedDigest)
    fail('MAINTAINED_APPROVAL_REQUIRED','The selected source, positioning, or wording differs from the approved review.');
  const sources=approval.selections.map(({source})=>JSON.stringify([source.presentationId,source.slideId]));
  if(new Set(sources).size!==sources.length)
    fail('MAINTAINED_SOURCE_DUPLICATE','Select each maintained source slide only once.');
}

function actionList(approval,phaseAnchors){
  const actions=new Map();
  for(const [selectionOrder,{source,phase}] of approval.selections.entries()){
    if(!actions.has(source.presentationId))
      actions.set(source.presentationId,{sourcePresentationId:source.presentationId,
        sourceLabel:source.sourceLabel,sourceRevisionId:source.revisionId,sourceModifiedAt:source.modifiedAt,slides:[]});
    const action=actions.get(source.presentationId);
    if(action.sourceRevisionId!==source.revisionId||action.sourceModifiedAt!==source.modifiedAt)
      fail('MAINTAINED_SOURCE_CHANGED','Select slides from one reviewed revision of each source presentation.');
    action.slides.push({slideId:source.slideId,slideNumber:source.slideNumber,title:source.title,
      fingerprint:source.fingerprint,phase,afterSlideId:phaseAnchors[phase],selectionOrder});
  }
  return [...actions.values()].map(action=>({...action,slides:action.slides.sort((a,b)=>a.slideNumber-b.slideNumber)}));
}

function stagedScope(prepared){
  return hash({destination:prepared.destination,before:prepared.before,approval:prepared.approval});
}

const journalKey=destinationId=>'maintained-import-'+hash(destinationId);

function validateAnchors(destination,before,selections){
  const index=new Map(before.slides.map((slide,i)=>[slide.slideId,i]));
  let previous=-1;
  for(const phase of [...new Set(selections.map(selection=>selection.phase))].sort((a,b)=>a-b)){
    const position=index.get(destination.phaseAnchors?.[phase]);
    if(position===undefined||position<=previous)
      fail('MAINTAINED_ANCHOR_REQUIRED','Bind every selected phase to a distinct existing slide in phase order.');
    previous=position;
  }
}

// A prepared receipt is ephemeral, may be held in host memory, and includes
// no provider credentials. Never write it into a repository or send it to the
// App Foundry browser. The journal stores only fingerprints and stage labels.
export async function prepareMaintainedImport({approval,destination,client,journal}){
  validateApproval(approval);
  requireHost(client,journal);
  if(!isString(destination?.presentationId)
    ||approval.selections.some(selection=>selection.source.presentationId===destination.presentationId))
    fail('MAINTAINED_DESTINATION_REQUIRED','Use the approved private draft as the separate import destination.');
  return journal.exclusive(journalKey(destination.presentationId),async entry=>{
    if(await entry.read())
      fail('MAINTAINED_IMPORT_RECONCILE','This draft already has a maintained-slide import. Check that import before continuing.');
    await client.assertPrivatePresentation(destination.presentationId);
    const before=readSnapshot(await client.readPresentation(destination.presentationId));
    if(destination.revisionId&&before.revisionId!==destination.revisionId)
      fail('MAINTAINED_DESTINATION_CHANGED','The destination changed after review. Read its current revision before importing.');
    validateAnchors(destination,before,approval.selections);
    const digests=approval.selections.map(selection=>maintainedPageDigest(selection.slide));
    if(new Set(digests).size!==digests.length)
      fail('MAINTAINED_SOURCE_AMBIGUOUS','The reviewed slides are indistinguishable in native readback.');
    const prepared={approval:structuredClone(approval),destination:structuredClone(destination),before};
    const actions=actionList(approval,destination.phaseAnchors);
    await entry.write({scope:stagedScope(prepared),status:'awaiting_native_import'});
    return {...prepared,actions};
  });
}

function matchImported(approval,before,observed){
  const originalIds=new Set(before.slides.map(slide=>slide.slideId));
  const snapshot=readSnapshot(observed);
  const originals=snapshot.slides.filter(slide=>originalIds.has(slide.slideId));
  if(hash(originals)!==hash(before.slides))
    fail('MAINTAINED_DESTINATION_CHANGED','The original slides changed during import. Inspect the private draft before continuing.');
  const copies=observed.slides.filter(slide=>!originalIds.has(slide.objectId));
  if(copies.length!==approval.selections.length)
    fail('MAINTAINED_IMPORT_RECONCILE','The private draft has an unexpected number of new slides. Inspect the import before continuing.');
  const nativeDigests=copies.map(maintainedPageDigest);
  return approval.selections.map(selection=>{
    const expected=maintainedPageDigest(selection.slide);
    const matches=copies.filter((_,index)=>nativeDigests[index]===expected);
    if(matches.length!==1)
      fail('MAINTAINED_IMPORT_UNVERIFIED','An imported page does not match exactly one approved maintained slide.');
    return {selection,slide:matches[0]};
  });
}

function positionRequests({observed,before,copies,phaseAnchors}){
  const insertedByAnchor=new Map();
  for(const {selection,slide} of copies){
    const anchor=phaseAnchors[selection.phase];
    const inserted=insertedByAnchor.get(anchor)??[];
    inserted.push(slide.objectId);
    insertedByAnchor.set(anchor,inserted);
  }
  const current=observed.slides.map(slide=>slide.objectId);
  const expected=before.slides.flatMap(({slideId})=>[slideId,...(insertedByAnchor.get(slideId)??[])]);
  const requests=[];
  for(const [anchor,inserted] of insertedByAnchor){
    let previous=anchor;
    for(const slideId of inserted){
      const existingIndex=current.indexOf(slideId),insertionIndex=current.indexOf(previous)+1;
      if(existingIndex!==insertionIndex){
        requests.push({updateSlidesPosition:{slideObjectIds:[slideId],insertionIndex}});
        current.splice(existingIndex,1);
        current.splice(insertionIndex-Number(existingIndex<insertionIndex),0,slideId);
      }
      previous=slideId;
    }
  }
  if(hash(current)!==hash(expected))
    fail('MAINTAINED_ORDER_UNVERIFIED','Could not place all imported pages without moving a reviewed original slide.');
  return {requests,expected};
}

function elementIds(slide){
  const ids=new Set();
  function add(elements){
    for(const element of elements){
      if(element.objectId)ids.add(element.objectId);
      if(Array.isArray(element.elementGroup?.children))add(element.elementGroup.children);
    }
  }
  add(slide.pageElements);
  return ids;
}

async function prepareLocalization(copies,localizeSlides){
  const requests=[],verify=new Map();
  for(const {selection,slide} of copies){
    if(!selection.localization)continue;
    if(typeof localizeSlides!=='function')
      fail('MAINTAINED_LOCALIZATION_REQUIRED','Connect the approved native translation step before finalizing this import.');
    const localized=await localizeSlides({approvedSelection:selection,sourceSlide:selection.slide,importedSlide:slide});
    if(!Array.isArray(localized?.requests)||!localized.requests.length||typeof localized.verify!=='function')
      fail('MAINTAINED_LOCALIZATION_REQUIRED','Supply the reviewed translation edits and their output verification.');
    const ids=elementIds(slide);
    for(const request of localized.requests){
      const operations=Object.entries(request??{});
      const [method,parameters]=operations[0]??[];
      if(operations.length!==1||!localizationOperations.has(method)||!ids.has(parameters?.objectId))
        fail('MAINTAINED_LOCALIZATION_OUT_OF_SCOPE','Translation edits must target only elements of the approved imported slide.');
    }
    requests.push(...localized.requests);
    verify.set(slide.objectId,localized.verify);
  }
  return {requests,verify};
}

function finalizationProof(order,copies){
  return {orderDigest:hash(order.expected),importedIdDigests:copies.map(copy=>hash(copy.slide.objectId))};
}

async function verifyFinalization(presentation,prepared,proof,verifyLocalizedSlide){
  const {before,approval}=prepared;
  if(!/^[a-f0-9]{64}$/.test(proof?.orderDigest)||!Array.isArray(proof.importedIdDigests)
    ||proof.importedIdDigests.length!==approval.selections.length
    ||proof.importedIdDigests.some(id=>!/^[a-f0-9]{64}$/.test(id))
    ||new Set(proof.importedIdDigests).size!==proof.importedIdDigests.length)
    fail('MAINTAINED_IMPORT_RECONCILE','The interrupted import needs an intact verification record.');
  const native=readSnapshot(presentation);
  const originalIds=new Set(before.slides.map(slide=>slide.slideId));
  if(hash(native.slides.map(slide=>slide.slideId))!==proof.orderDigest
    ||hash(native.slides.filter(slide=>originalIds.has(slide.slideId)))!==hash(before.slides))
    fail('MAINTAINED_ORDER_UNVERIFIED','The private deck does not have the full approved slide order and original content.');
  const slideByDigest=new Map(presentation.slides.map(slide=>[hash(slide.objectId),slide]));
  for(const [index,selection] of approval.selections.entries()){
    const renderedSlide=slideByDigest.get(proof.importedIdDigests[index]);
    if(!renderedSlide||originalIds.has(renderedSlide.objectId))
      fail('MAINTAINED_IMPORT_UNVERIFIED','The private draft is missing an exact imported slide.');
    if(selection.localization){
      if(typeof verifyLocalizedSlide!=='function'
        ||await verifyLocalizedSlide({approvedSelection:selection,sourceSlide:selection.slide,renderedSlide})!==true)
        fail('MAINTAINED_LOCALIZATION_UNVERIFIED','The native slide does not match its approved translation.');
    }else if(maintainedPageDigest(renderedSlide)!==maintainedPageDigest(selection.slide))
      fail('MAINTAINED_IMPORT_UNVERIFIED','A maintained slide changed during finalization.');
  }
  return hash(native);
}

function assertPrepared(saved,prepared){
  if(!saved||saved.scope!==stagedScope(prepared))
    fail('MAINTAINED_IMPORT_RECONCILE','This import does not match the reviewed private build.');
}

function finalizingFault(error,operation){
  return Object.assign(new Error(error?.message||'The private import finalization was interrupted.',{cause:error}),{
    code:error?.code,status:error?.status,providerCode:error?.providerCode,operation:error?.operation,
    maintainedImportStage:'finalizing',maintainedImportOperation:operation,
  });
}

function verifyCompleted(saved,presentation,count){
  if(saved.finalDigest!==hash(readSnapshot(presentation)))
    fail('MAINTAINED_DESTINATION_CHANGED','The completed draft changed after maintained-slide verification.');
  return {importedCount:count,reused:true};
}

export async function finishMaintainedImport({prepared,client,journal,localizeSlides}){
  requireHost(client,journal,{write:true});
  validateApproval(prepared?.approval);
  const {approval,destination,before}=prepared;
  return journal.exclusive(journalKey(destination.presentationId),async entry=>{
    const saved=await entry.read();
    assertPrepared(saved,prepared);
    if(saved.status==='finalizing')
      throw finalizingFault(Object.assign(new Error('The previous finalization may have changed the draft. Inspect its result before retrying.'),
        {code:'MAINTAINED_IMPORT_RECONCILE'}));

    await client.assertPrivatePresentation(destination.presentationId);
    const observed=await client.readPresentation(destination.presentationId);
    if(saved.status==='complete')return verifyCompleted(saved,observed,approval.selections.length);
    if(saved.status!=='awaiting_native_import')
      fail('MAINTAINED_IMPORT_RECONCILE','Reconcile the recorded stage before finalizing this import.');

    const copies=matchImported(approval,before,observed);
    const order=positionRequests({observed,before,copies,phaseAnchors:destination.phaseAnchors});
    const localization=await prepareLocalization(copies,localizeSlides);
    const requests=[...order.requests,...localization.requests];

    const proof=finalizationProof(order,copies);
    await entry.write({...saved,status:'finalizing',proof});
    let operation='batch';
    try{
      if(requests.length)await client.batch(destination.presentationId,requests,observed.revisionId);
      operation='readback';
      await client.assertPrivatePresentation(destination.presentationId);
      // The exact post-copy snapshot already verifies the final revision if
      // neither placement nor localization requires another write.
      const finished=requests.length?await client.readPresentation(destination.presentationId):observed;
      const finalDigest=await verifyFinalization(finished,prepared,proof,
        ({renderedSlide})=>localization.verify.get(renderedSlide.objectId)(renderedSlide));
      await entry.write({...saved,status:'complete',finalDigest});
    }catch(error){throw finalizingFault(error,operation);}
    return {importedCount:copies.length,reused:false};
  });
}

// An interrupted Google call may have applied the complete authorized batch.
// Reconcile only by readback. A missing, partial, or changed result remains
// pending for inspection and can never trigger a second provider mutation.
export async function reconcileMaintainedImport({prepared,client,journal,verifyLocalizedSlide,observedBeforeWrite}){
  requireHost(client,journal);
  validateApproval(prepared?.approval);
  const {destination,approval,before}=prepared;
  return journal.exclusive(journalKey(destination.presentationId),async entry=>{
    const saved=await entry.read();
    assertPrepared(saved,prepared);
    if(saved.status!=='finalizing'&&saved.status!=='complete')
      fail('MAINTAINED_IMPORT_RECONCILE','No interrupted finalization is recorded for this private draft.');
    await client.assertPrivatePresentation(destination.presentationId);
    const observed=await client.readPresentation(destination.presentationId);
    if(saved.status==='complete')return verifyCompleted(saved,observed,approval.selections.length);
    let {proof}=saved;
    if(!proof){
      // Earlier host runs did not persist the ID digests. The same host can
      // still verify an interrupted run using its original, transient read.
      if(!observedBeforeWrite)
        fail('MAINTAINED_IMPORT_RECONCILE','The recorded import needs the original pre-finalization native read for verification.');
      const copies=matchImported(approval,before,observedBeforeWrite);
      const order=positionRequests({observed:observedBeforeWrite,before,copies,phaseAnchors:destination.phaseAnchors});
      proof=finalizationProof(order,copies);
    }
    const finalDigest=await verifyFinalization(observed,prepared,proof,verifyLocalizedSlide);
    await entry.write({scope:saved.scope,status:'complete',finalDigest});
    return {importedCount:approval.selections.length,reused:true};
  });
}

