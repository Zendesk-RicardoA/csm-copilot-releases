// Host-only executor. The web server never imports this module. The client is
// the user's existing Google connector, not a new OAuth or cloud credential.
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const stop=(code,message)=>{const e=new Error(message);e.code=code;throw e;};
const points=(value,unit)=>unit==='EMU'?value/12700:unit==='PT'?value:NaN;
const pointSize=(width,height)=>({width:{magnitude:width,unit:'PT'},height:{magnitude:height,unit:'PT'}});
const position=(x,y)=>({scaleX:1,scaleY:1,shearX:0,shearY:0,translateX:x,translateY:y,unit:'PT'});
const opaque=fill=>fill?.propertyState!=='NOT_RENDERED'&&fill?.solidFill?.color&&(fill.solidFill.alpha??1)===1;

function roundedPieces(x,y,width,height,radius,fill) {
  const pieces=[];
  const add=(type,x,y,w,h)=>pieces.push({type,x,y,w,h,fill});
  if(radius<=0){add('RECTANGLE',x,y,width,height);return pieces;}
  const diameter=radius*2;
  const wide=width-diameter>0.0001,tall=height-diameter>0.0001;
  if(wide)add('RECTANGLE',x+radius,y,width-diameter,height);
  if(tall)add('RECTANGLE',x,y+radius,width,height-diameter);
  // A capsule shares corner circles along its narrow edge.
  for(const cx of wide?[x,x+width-diameter]:[x])
    for(const cy of tall?[y,y+height-diameter]:[y])add('ELLIPSE',cx,cy,diameter,diameter);
  return pieces;
}

function nativeRoundedShapes(plan,requests) {
  const radii=Object.entries(plan.cornerRadii||{});
  if(!radii.length)return {expand:request=>[request],verify:()=>{}};
  const byId=new Map(),usedIds=new Set(plan.slideIds),replacements=new Map();
  for(const request of requests){
    const [operation,value]=Object.entries(request)[0]||[];
    if(!value?.objectId)continue;
    usedIds.add(value.objectId);
    if(!byId.has(value.objectId))byId.set(value.objectId,[]);
    byId.get(value.objectId).push({operation,value});
  }
  for(const [id,radius] of radii){
    const operations=byId.get(id)||[];
    const [{operation,value:shape}={}, {operation:propertyOperation,value:properties}={}]=operations;
    if(operations.length!==2||operation!=='createShape'||shape.shapeType!=='ROUND_RECTANGLE'||propertyOperation!=='updateShapeProperties')continue;
    const {pageObjectId,size,transform:t}=shape.elementProperties;
    if(t.shearX||t.shearY)continue;
    const w=points(size.width.magnitude,size.width.unit)*t.scaleX,h=points(size.height.magnitude,size.height.unit)*t.scaleY;
    const x=points(t.translateX,t.unit)+Math.min(0,w),y=points(t.translateY,t.unit)+Math.min(0,h);
    const width=Math.abs(w),height=Math.abs(h),shortSide=Math.min(width,height);
    if(![x,y,width,height,radius].every(Number.isFinite)||shortSide<=0||radius<0
      ||radius>shortSide/2+0.001||Math.abs(radius-shortSide/6)<0.01)continue;
    const r=Math.min(radius,shortSide/2);
    const {shapeBackgroundFill:fill,outline}=properties.shapeProperties;
    if(!opaque(fill))continue;
    const hasOutline=outline?.propertyState!=='NOT_RENDERED'&&(outline?.outlineFill||outline?.propertyState==='RENDERED');
    const weight=outline?.weight?points(outline.weight.magnitude,outline.weight.unit):1;
    if(hasOutline&&(!opaque(outline.outlineFill)||outline.dashStyle&&outline.dashStyle!=='SOLID'
      ||!Number.isFinite(weight)||weight<0||weight>=shortSide))continue;

    // Use an opaque outer silhouette and an inset fill for a solid outline.
    // Translucent and dashed shapes retain their original native treatment.
    let pieces=roundedPieces(x,y,width,height,r,fill);
    if(hasOutline&&weight>0){
      const half=weight/2;
      pieces=[
        ...roundedPieces(x-half,y-half,width+weight,height+weight,r+half,outline.outlineFill),
        ...roundedPieces(x+half,y+half,width-weight,height-weight,Math.max(0,r-half),fill)
      ];
    }
    const create=[],update=[],ids=[];
    for(const [i,piece] of pieces.entries()){
      const objectId='isma_round_'+createHash('sha256').update(id+':'+i).digest('hex').slice(0,24);
      if(usedIds.has(objectId))stop('NATIVE_SHAPE_ID_COLLISION','A rounded shape conflicts with another reviewed object.');
      usedIds.add(objectId);ids.push(objectId);
      create.push({createShape:{objectId,shapeType:piece.type,elementProperties:{
        pageObjectId,size:pointSize(piece.w,piece.h),transform:position(piece.x,piece.y)
      }}});
      update.push({updateShapeProperties:{objectId,shapeProperties:{
        shapeBackgroundFill:{solidFill:structuredClone(piece.fill.solidFill)},outline:{propertyState:'NOT_RENDERED'}
      },fields:'shapeBackgroundFill,outline'}});
    }
    replacements.set(id,{create,update,ids,pageObjectId});
  }
  function expand(request){
    const shape=replacements.get(request.createShape?.objectId);
    if(shape)return shape.create;
    const properties=replacements.get(request.updateShapeProperties?.objectId);
    return properties?properties.update:[request];
  }
  function verify(native,cursor){
    if(!replacements.size)return;
    const objectsBySlide=new Map(native.slides.map(slide=>[slide.objectId,new Set((slide.pageElements||[]).map(element=>element.objectId))]));
    for(const request of requests.slice(0,cursor)){
      const model=replacements.get(request.createShape?.objectId);
      if(model&&!model.ids.every(id=>objectsBySlide.get(model.pageObjectId)?.has(id)))
        stop('NATIVE_ROUNDED_SHAPES_CHANGED','The provider output is missing a reviewed rounded shape. Reconcile the existing file before continuing.');
    }
  }
  return {expand,verify};
}

export async function runNativeGoogleDraft({plan,authorization,client,journal,now=()=>Date.now(),onProgress=()=>{},wait=delay}) {
  if(!plan || plan.externalWrites!==0 || !plan.contentDigest || !Array.isArray(plan.slideIds) || !plan.slideIds.length)stop('NATIVE_PLAN_REQUIRED','Compile the complete reviewed native plan first.');
  const scope={jobKey:authorization?.jobKey,contentDigest:plan.contentDigest,designDigest:plan.designDigest,actorRef:authorization?.actorRef,folderId:authorization?.folderId};
  function authorized(){if(authorization?.explicit!==true || !scope.jobKey || !scope.actorRef || !scope.folderId || authorization.contentDigest!==plan.contentDigest || !Number.isFinite(authorization.expiresAt) || authorization.expiresAt<=now())stop('DRAFT_AUTHORIZATION_REQUIRED','Authorize this exact content and private destination before creating a deck.');}
  authorized();
  if(!client || !journal?.exclusive)stop('HOST_CONNECTION_REQUIRED','Use the existing desktop Google connection and private build journal.');
  const requests=plan.requests.filter(r=>!r.createSlide),rounded=nativeRoundedShapes(plan,requests);
  return journal.exclusive(scope.jobKey,async entry=>{
    let saved=await entry.read();
    if(saved && JSON.stringify(saved.scope)!==JSON.stringify(scope))stop('BUILD_SCOPE_CHANGED','This build belongs to another content version, person or destination.');
    await client.assertPrivateFolder(scope.folderId);
    if(saved?.status==='complete'){
      rounded.verify(await client.read(saved.presentationId),requests.length);
      await client.verify(saved.presentationId,plan,scope.folderId);return {...saved,reused:true};
    }
    if(saved?.pending)stop('BUILD_NEEDS_RECONCILIATION','The previous Google response was interrupted. Inspect the recorded file and pending operation before continuing; do not create another deck.');
    saved??={scope,status:'new',cursor:0};
    const persist=async()=>entry.write(saved);
    const external=async(label,fn)=>{authorized();saved.pending=label;await persist();const result=await fn();delete saved.pending;return result;};
    if(!saved.presentationId){
      const created=await external('create-private-presentation',()=>client.create(plan.createPresentation.title));
      if(!created?.presentationId)stop('GOOGLE_CREATE_UNCONFIRMED','Google did not return a file reference. Reconcile this operation before retrying.');
      saved.presentationId=created.presentationId;saved.status='created';await persist();
    }
    if(!saved.destinationVerified){
      await external('verify-private-destination',()=>client.placePrivate(saved.presentationId,scope.folderId));saved.destinationVerified=true;await persist();
    }
    const read=()=>client.read(saved.presentationId);
    let native=await read();
    const dim=d=>points(d?.magnitude,d?.unit);
    if(Math.abs(dim(native.pageSize?.width)-720)>.01||Math.abs(dim(native.pageSize?.height)-405)>.01||!Number.isFinite(dim(native.pageSize?.width))||!Number.isFinite(dim(native.pageSize?.height)))stop('NATIVE_PAGE_SIZE_MISMATCH','The output page size differs from the reviewed design.');
    if(saved.revision && saved.revision!==native.revisionId)stop('BUILD_CHANGED','The partial Google deck changed. Inspect it before resuming this build.');
    rounded.verify(native,saved.cursor);
    const batch=async(requests,label,imagePath)=>{
      const delays=[8000,16000,32000,60000,60000];
      for(let attempt=0;;attempt++){
        try{
          await external(label,()=>client.batch(saved.presentationId,requests,native.revisionId,imagePath));
          break;
        }catch(error){
          if(error?.code!=='GOOGLE_WRITE_RATE_LIMITED')throw error;
          // A confirmed quota rejection did not apply the revision-guarded batch.
          delete saved.pending;
          await persist();
          if(attempt===delays.length)throw error;
          await wait(delays[attempt]);
        }
      }
      native=await read();saved.revision=native.revisionId;
    };
    if(!saved.structureCreated){
      if(native.slides.length>1)stop('OUTPUT_NOT_EMPTY','Use the newly created empty private presentation.');
      if(native.slides[0]?.pageElements?.length){
        if(!client.assertEmpty)stop('OUTPUT_NOT_EMPTY','Verify the newly created title placeholders before replacing them.');
        await client.assertEmpty(saved.presentationId,native.slides[0].objectId);
      }
      const initial=native.slides[0]?.objectId;
      await batch([...plan.slideIds.map(objectId=>({createSlide:{objectId,slideLayoutReference:{predefinedLayout:'BLANK'}}})),...(initial?[{deleteObject:{objectId:initial}}]:[])],'create-slide-structure');
      if(native.slides.map(s=>s.objectId).join('|')!==plan.slideIds.join('|'))stop('NATIVE_SLIDE_SET_CHANGED','The created slide order differs from the reviewed deck.');
      saved.structureCreated=true;await persist();
    }
    while(saved.cursor<requests.length){
      let end=saved.cursor;
      const chunk=[],image=requests[end].createImage;
      if(image){chunk.push(requests[end++]);}
      else while(end<requests.length&&!requests[end].createImage){
        const expanded=rounded.expand(requests[end]);
        if(chunk.length+expanded.length>120)break;
        chunk.push(...expanded);end++;
      }
      await batch(chunk,'native-content-'+saved.cursor,image?.url);
      saved.cursor=end;await persist();onProgress({stage:'content',completed:end,total:requests.length});
    }
    if(!saved.notesWritten){
      const noteRequests=[];
      for(const note of plan.speakerNotes){const slide=native.slides.find(s=>s.objectId===note.slideObjectId),id=slide?.slideProperties?.notesPage?.notesProperties?.speakerNotesObjectId;
        if(!id)stop('NOTES_TARGET_REQUIRED','Read the provider-returned speaker-note object for every slide.');
        const existing=slide.slideProperties.notesPage.pageElements?.find(e=>e.objectId===id)?.shape?.text?.textElements?.map(e=>e.textRun?.content||'').join('')||'';
        if(existing.trim())stop('NOTES_CHANGED','The private notes already contain text. Inspect them before continuing.');
        noteRequests.push({insertText:{objectId:id,insertionIndex:0,text:note.text}});
      }
      await batch(noteRequests,'write-private-source-notes');saved.notesWritten=true;await persist();
    }
    rounded.verify(native,requests.length);
    const proof=await client.verify(saved.presentationId,plan,scope.folderId);
    saved.status='complete';saved.proof=proof;saved.completedAt=now();await persist();onProgress({stage:'complete',completed:plan.slideIds.length,total:plan.slideIds.length});
    return {...saved,reused:false};
  });
}
