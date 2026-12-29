import {createHash} from 'node:crypto';
import {fingerprintMaintainedSlide} from './maintained-library.mjs';

const replacements=new Map([[3,'progress'],[4,'opportunities'],[6,'focus']]);
const retainedSlots=[1,2,5,7,8,9,10,11,12];
const coverDatePlaceholder='MONTH YEAR';
export const RENEWAL_TEMPLATE_ROLES=Object.freeze(['progress','renewal_peer_comparison','opportunities','focus']);
const fail=message=>{throw Object.assign(new Error(message),{code:'RENEWAL_TEMPLATE_ASSEMBLY_REQUIRED'});};
const sameOrder=(a,b)=>a.length===b.length&&a.every((id,i)=>id===b[i]);
const slideFingerprint=page=>fingerprintMaintainedSlide({...page,pageElements:page.pageElements??[]});
function speakerNotes(page) {
  const notes=page.slideProperties?.notesPage;
  const speaker=notes?.pageElements?.find(element=>element.objectId===notes.notesProperties?.speakerNotesObjectId);
  return (speaker?.shape?.text?.textElements??[]).map(node=>node.textRun?.content??'').join('').trimEnd();
}

function copyContent(page) {
  const elements=items=>items.flatMap(item=>[
    [item.shape?.shapeType??null,!!item.image,!!item.line,(item.shape?.text?.textElements??[])
      .filter(node=>node.textRun).map(({textRun})=>[textRun.content,textRun.style?.link?.url??null])],
    ...elements(item.elementGroup?.children??[]),
  ]);
  return JSON.stringify({elements:elements(page.pageElements??[]),notes:speakerNotes(page)});
}

function slideText(elements) {
  return elements.flatMap(element => [
    (element.shape?.text?.textElements ?? []).map(run => run.textRun?.content ?? '').join('').trim(),
    ...slideText(element.elementGroup?.children ?? []),
  ]);
}

export function renewalTemplateOrder(roles,slideIds,copies) {
  const roleIds=new Map(roles.map((role,i)=>[role,slideIds[i]]));
  if(!sameOrder(roles,RENEWAL_TEMPLATE_ROLES)||slideIds.length!==roles.length||copies.length!==9
    ||[...slideIds,...copies].some(id=>typeof id!=='string'||!id)
    ||new Set([...slideIds,...copies]).size!==slideIds.length+copies.length)
    fail('Use all approved renewal roles and nine distinct native template copies.');
  const result=[];
  let copyIndex=0;
  for(let slot=1;slot<=12;slot++){
    const role=replacements.get(slot);
    result.push(role?roleIds.get(role):copies[copyIndex++]);
    if(slot===3)result.push(roleIds.get('renewal_peer_comparison'));
  }
  return result;
}

function moveRequests(current,order) {
  const working=[...current],requests=[];
  for(const [index,id] of order.entries()){
    if(working[index]===id)continue;
    const from=working.indexOf(id);
    if(from<index)fail('The observed deck cannot be reordered safely.');
    requests.push({updateSlidesPosition:{slideObjectIds:[id],insertionIndex:index}});
    working.splice(index,0,working.splice(from,1)[0]);
  }
  return requests;
}

export async function prepareRenewalTemplate({client,sourceId}) {
  if(typeof sourceId!=='string'||!/^[A-Za-z0-9_-]+$/.test(sourceId))
    fail('Bind the exact approved renewal presentation ID in the private desktop runtime.');
  const outline=await client.getLibraryOutline(sourceId);
  if(!outline.modifiedAt||outline.slides.length!==12)
    fail('Review the exact 12-slide renewal master before exporting.');
  const selections=await Promise.all(outline.slides.filter(slide=>!replacements.has(slide.slideNumber)).map(async(slide,index)=>{
    const page=await client.getLibrarySlide(sourceId,slide.objectId);
    const skipped=page.slideProperties.isSkipped===true;
    if(skipped!==[7,8,9].includes(slide.slideNumber))
      fail('The shared renewal deck has changed its approved skipped pages.');
    return {slideId:slide.objectId,selectionOrder:index,fingerprint:slideFingerprint(page),skipped,content:copyContent(page)};
  }));
  const current=await client.getLibraryVersion(sourceId);
  if(current.modifiedAt!==outline.modifiedAt||(current.revisionId??null)!==(outline.revisionId??null))
    fail('The shared renewal deck changed while its slides were being checked.');
  return {sourcePresentationId:sourceId,sourceModifiedAt:outline.modifiedAt,
    sourceRevisionId:outline.revisionId??null,selections};
}

// The desktop host supplies approved shared sources. The draft author never
// provides a master ID. A fixed slot may be sourced from any reviewed library.
export async function prepareRenewalSharedLibrary({client,sources}) {
  if(!Array.isArray(sources)||!sources.length)fail('Connect the approved shared renewal slide library.');
  const mapped=sources.flatMap(source=>(Array.isArray(source?.slots)?source.slots:[]));
  if(!sameOrder(mapped.map(item=>item?.slot).sort((a,b)=>a-b),retainedSlots)
    ||sources.some(source=>typeof source?.presentationId!=='string'||!source.presentationId.trim()||!source.slots?.length)
    ||new Set(sources.map(source=>source.presentationId)).size!==sources.length)
    fail('Map each of the nine retained renewal slots once to an approved shared source.');
  const groups=await Promise.all(sources.map(async({presentationId,slots})=>{
    const outline=await client.getLibraryOutline(presentationId);
    if(!outline.modifiedAt)fail('Use the verified shared slide library for this renewal path.');
    const selections=await Promise.all(slots.map(async({slot,slideNumber,fingerprint})=>{
      const matches=outline.slides.filter(slide=>slide.slideNumber===slideNumber);
      if(matches.length!==1)fail('The shared library is missing an exact approved renewal slide.');
      const [slide]=matches,page=await client.getLibrarySlide(presentationId,slide.objectId);
      const skipped=page.slideProperties.isSkipped===true;
      if(skipped!==[7,8,9].includes(slot))fail('The shared renewal slide has an unexpected skipped state.');
      if(typeof fingerprint!=='string'||fingerprint!==slideFingerprint(page))
        fail('The shared library slide differs from the approved renewal source.');
      return {slot,slideId:slide.objectId,selectionOrder:slot,fingerprint,skipped,content:copyContent(page)};
    }));
    if(new Set(selections.map(slide=>slide.slideId)).size!==selections.length)
      fail('Each retained slot needs its own native shared-library page.');
    const current=await client.getLibraryVersion(presentationId);
    if(current.modifiedAt!==outline.modifiedAt||(current.revisionId??null)!==(outline.revisionId??null))
      fail('A shared renewal source changed while its slides were being checked.');
    return {sourcePresentationId:presentationId,sourceModifiedAt:outline.modifiedAt,
      sourceRevisionId:outline.revisionId??null,selections:selections.sort((a,b)=>a.slot-b.slot)};
  }));
  return {groups,selections:groups.flatMap(group=>group.selections).sort((a,b)=>a.slot-b.slot)};
}

export async function assembleRenewalTemplate({client,importSlides,template,plan,presentationId,operationKey,entry,assertCurrent=()=>{},now=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const read=async()=>{await client.assertPrivatePresentation(presentationId);return client.readPresentation(presentationId);};
  const roles=plan.expected.roles,original=plan.slideIds;
  let current=await read(),state=await entry.read();
  const ids=()=>current.slides.map(slide=>slide.objectId);
  if(!state){
    if(!sameOrder(ids(),original))fail('Read the original private draft before inserting the renewal template.');
    const fingerprints=current.slides.map(slideFingerprint);
    await entry.write({stage:'copy_pending',fingerprints});
    const bySelection=new Map();
    const groups=template.groups??[template];
    for(const [index,group] of groups.entries()){
      assertCurrent();
      const before=ids(),anchor=before.at(-1);
      const digest=createHash('sha256').update(groups.length===1?operationKey:JSON.stringify([operationKey,index])).digest('hex');
      await importSlides({presentationId,operationKey:digest,action:{...group,
        slides:group.selections.map(slide=>({...slide,phase:1,afterSlideId:anchor}))}});
      const expectedCount=before.length+group.selections.length;
      for(let attempt=0;attempt<4;attempt++){
        current=await read();
        if(ids().length>=expectedCount)break;
        if(attempt<3)await wait(400*(attempt+1));
      }
      const arrived=ids().slice(before.length);
      if(!sameOrder(ids().slice(0,before.length),before)||arrived.length!==group.selections.length)
        fail('Verify the native copy receipt before arranging the renewal deck.');
      for(const [i,slide] of group.selections.entries()){
        if(copyContent(current.slides.find(page=>page.objectId===arrived[i]))!==slide.content)
          fail('A native template copy changed visible text, artwork structure, links or speaker notes.');
        bySelection.set(slide,arrived[i]);
      }
    }
    const copied=template.selections.map(slide=>bySelection.get(slide));
    state={stage:'copied',fingerprints,copied};
    await entry.write(state);
  }
  if(state.stage==='copy_pending')fail('Reconcile the native copy receipt before retrying this draft.');
  const order=renewalTemplateOrder(roles,original,state.copied);
  if(ids().length!==order.length||!order.every(id=>ids().includes(id)))fail('The private draft has unexpected slides.');
  for(const [index,id] of original.entries()){
    if(slideFingerprint(current.slides.find(slide=>slide.objectId===id))!==state.fingerprints[index])
      fail('An approved generated slide changed during assembly.');
  }
  const requests=moveRequests(ids(),order);
  const coverId=order[0];
  const cover=()=>slideText(current.slides.find(slide=>slide.objectId===coverId).pageElements??[]);
  let coverMonth;
  if(cover().some(text=>text.includes(coverDatePlaceholder))){
    const occurrences=cover().flatMap(text=>text.split(coverDatePlaceholder).slice(1)).length;
    if(occurrences!==1||!cover().includes(coverDatePlaceholder))
      fail('Verify the single editable date placeholder on the renewal cover.');
    coverMonth=new Intl.DateTimeFormat(plan.deckLocale??'en',{
      month:'long',year:'numeric',
    }).format(now());
    requests.push({replaceAllText:{
      containsText:{text:coverDatePlaceholder,matchCase:true},
      replaceText:coverMonth,pageObjectIds:[coverId],
    }});
  }
  for(const [index,id] of state.copied.entries()){
    const currentSlide=current.slides.find(slide=>slide.objectId===id);
    const skipped=template.selections[index].skipped;
    if((currentSlide.slideProperties.isSkipped===true)!==skipped)requests.push({updateSlideProperties:{
      objectId:id,slideProperties:{isSkipped:skipped},fields:'isSkipped'}});
  }
  if(requests.length){assertCurrent();await client.batch(presentationId,requests,current.revisionId);current=await read();}
  if(!sameOrder(ids(),order)||state.copied.some((id,i)=>(current.slides.find(s=>s.objectId===id).slideProperties.isSkipped===true)!==template.selections[i].skipped))
    fail('The final order or skipped state could not be verified.');
  if(coverMonth&&!cover().includes(coverMonth))
    fail('The final renewal cover month could not be verified.');
  await entry.write({...state,stage:'ordered'});
  return {slideIds:order,revisionId:current.revisionId};
}
