// Adapter for the Google tools already connected in the desktop host.
// No browser token, new OAuth client or cloud Google connection.
const textRunFields=fields=>"shape(text(textElements(textRun("+fields+"))))";
const notesFields="slideProperties(notesPage(objectId,notesProperties(speakerNotesObjectId),pageElements(objectId,"
  +textRunFields("content")+")))";
const standardReadFields="presentationId,title,revisionId,pageSize,slides(objectId,pageElements(objectId),"+notesFields+")";
const templateStyleFields="content,style(weightedFontFamily,link,underline,foregroundColor)";
const verificationFields="presentationId,title,revisionId,slides(objectId,pageElements(objectId,image,"
  +textRunFields(templateStyleFields)+"),"+notesFields+")";

export function createGoogleConnectorClient(tools,{wait=waitForGoogle}={}) {

const observations=createGoogleObservations(tools,wait);
const unwrapWrite=result=>{
  if(result?.isError)throw new Error("The Google connector could not confirm this write.");
  const found=connectorPayload(result);
  if(!isObject(found))throw new Error("The Google connector could not confirm this write.");
  return found;
};
const metadata=id=>observations.metadata(id,"id,name,mimeType,parents,shared,permissions(type,role),webViewLink");
const privateMeta=m=>m.shared===false&&m.permissions?.length===1&&m.permissions[0].role==="owner";
const textOf=n=>(n?.shape?.text?.textElements||[]).map(e=>e.textRun?.content||"").join("");
const textRuns=n=>(n?.shape?.text?.textElements||[]).map(e=>e.textRun).filter(r=>r?.content.trim());
const white=style=>{const rgb=style?.foregroundColor?.opaqueColor?.rgbColor;return rgb?.red===1&&rgb.green===1&&rgb.blue===1;};
function verifyTemplateStyles(native,plan){
  const styleById=new Map(),byPage=new Map();
  for(const {updateTextStyle:style} of plan.requests){
    if(style?.textRange.type==='ALL')styleById.set(style.objectId,{...styleById.get(style.objectId),...style.style});
  }
  for(const {createShape:shape} of plan.requests){
    const page=shape?.elementProperties.pageObjectId,role=plan.expected.roles?.[plan.slideIds.indexOf(page)];
    const style=shape&&styleById.get(shape.objectId);
    const semibold=role==='what_was_heard'&&style?.weightedFontFamily?.weight===600;
    const link=role==='closing_summary'&&style?.link?.url;
    if(!semibold&&!link)continue;
    const targets=byPage.get(page)||[];
    targets.push({id:shape.objectId,semibold,link});
    byPage.set(page,targets);
  }
  for(const [page,targets] of byPage){
    const slide=native.slides.find(slide=>slide.objectId===page);
    for(const target of targets){
      const runs=textRuns(slide?.pageElements?.find(node=>node.objectId===target.id));
      if(!runs.length||runs.some(({style})=>target.semibold?
        style?.weightedFontFamily?.fontFamily!=='Inter'||style.weightedFontFamily.weight!==600:
        style?.link?.url!==target.link||style.underline!==true||!white(style))){
        throw new Error("A final native heading weight or resource link style does not match the approved template.");
      }
    }
  }
}
const client={
 assertEmpty:async(id,slideId)=>{const s=checkedPage(await observations.getPage(id,slideId),slideId,'slide');if((s.pageElements||[]).some(n=>!n.shape?.placeholder||textOf(n).trim()||n.image||n.table||n.line))throw new Error('The initial slide contains nonempty or non-placeholder content.');},
 assertPrivateFolder:async folder=>{const m=await metadata(folder);if((m.mime_type||m.mimeType)!=="application/vnd.google-apps.folder"||!privateMeta(m))throw new Error("The destination is not a verified owner-only folder.");},
 create:async title=>{const result=unwrapWrite(await tools.mcp__codex_apps__google_drive_create_file({mime_type:"application/vnd.google-apps.presentation",title}));return {presentationId:result.fileId||result.presentationId||result.id};},
 placePrivate:async(id,folder)=>{let m=await metadata(id);if(!privateMeta(m))throw new Error("The newly created output is not owner-only.");if(!(m.parent_ids||m.parents||[]).includes(folder)){unwrapWrite(await tools.mcp__codex_apps__google_drive_update_file({fileId:id,addParents:folder,...((m.parent_ids||m.parents||[]).length?{removeParents:(m.parent_ids||m.parents).join(",")}:{})}));}m=await metadata(id);if(!privateMeta(m)||!(m.parent_ids||m.parents||[]).includes(folder))throw new Error("Private placement was not verified.");},
 read:id=>observations.readPresentation(id,standardReadFields,{requirePageSize:true}),
 batch:async(id,requests,revision,imagePath)=>{
   if(!isString(revision))throw badObservation('write-revision');
   const result=await tools.mcp__codex_apps__google_drive_batch_update_presentation({presentation_id:id,requests,
     write_control:{requiredRevisionId:revision},...(imagePath?{image_uris:imagePath}:{})});
   if(result?.isError){
     const fault=googleFault(result);
     if(fault.codes.some(code=>Number(code)===429)
       ||/\bHTTP(?:Error)?\s*:?\s*429\b|\b429\b[\s:]*Too Many Requests/i.test(fault.text))
       throw googleError('GOOGLE_WRITE_RATE_LIMITED','Google Slides rejected this batch because of its write limit.','write',429);
   }
   unwrapWrite(result);
 },
 verify:async(id,plan,folder)=>{
   const native=await observations.readPresentation(id,verificationFields),m=await metadata(id);
   if(native.title!==plan.createPresentation.title||!privateMeta(m)||!(m.parent_ids||m.parents||[]).includes(folder)||native.slides.map(s=>s.objectId).join("|")!==plan.slideIds.join("|"))throw new Error("Final output scope or slide order changed.");
   const actualText=new Map();let images=0;
   for(const slide of native.slides){
     for(const node of slide.pageElements||[]){if(node.image)images++;const value=textOf(node).replace(/\n+$/,"");if(value)actualText.set(node.objectId,value);}
     const note=plan.speakerNotes.find(n=>n.slideObjectId===slide.objectId),target=slide.slideProperties.notesPage.notesProperties.speakerNotesObjectId;
     const notes=textOf(slide.slideProperties.notesPage.pageElements?.find(n=>n.objectId===target));
     if(notes.trimEnd()!==note.text.trimEnd())throw new Error("A final private source note does not match.");
   }
   if(actualText.size!==plan.expectedText.length||images!==plan.assets.length)throw new Error("Final native element count does not match.");
   for(const expected of plan.expectedText)if(actualText.get(expected.objectId)!==expected.text)throw new Error("Final native text does not match.");
   verifyTemplateStyles(native,plan);
   return {slides:native.slides.length,editableTextShapes:actualText.size,decorativeImages:images,sourceNotes:native.slides.length,ownerOnly:true,url:m.url||m.webViewLink||native.url||native.presentation_url};

 }
};

return client;
}


// The desktop owns this connection and runs the native Slides import action.
// Hosted App Foundry never receives the approved sources, customer deck or credentials.
const retryableStatuses=new Set([-32603,408,429,500,502,503,504]);
const retryableReasons=new Set(['INTERNAL','UNAVAILABLE','DEADLINE_EXCEEDED','RESOURCE_EXHAUSTED',
  'ECONNRESET','ETIMEDOUT','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT']);
const deniedStatuses=new Set([401,403]);
const deniedReasons=new Set(['PERMISSION_DENIED','UNAUTHENTICATED','FORBIDDEN','UNAUTHORIZED','INVALID_GRANT']);
const isString=value=>typeof value==='string'&&value.length>0;
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const waitForGoogle=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hasFaultCode=(observed,numeric,symbolic)=>observed.codes.some(code=>numeric.has(Number(code))||symbolic.has(code));

// Connector failures can be thrown as MCP errors or returned as structured
// tool error blocks. Classify them without echoing provider messages or IDs.
function googleFault(value){
  const causes=[value,value?.error,value?.data,value?.cause,value?.response,
    value?.structuredContent?.error,value?.structuredContent].filter(isObject);
  const codes=causes.flatMap(cause=>[cause.code,cause.status,cause.statusCode]).filter(code=>
    typeof code==='number'||typeof code==='string'&&/^(?:-?\d{3,5}|[A-Z_]{2,40})$/.test(code));
  const messages=[...causes.map(cause=>cause.message),
    ...(Array.isArray(value?.content)?value.content.filter(block=>block?.type==='text').map(block=>block.text):[])];
  return {codes,text:messages.filter(isString).map(message=>message.slice(0,512)).join('\n')};
}

function googleError(code,message,operation,providerCode){
  return Object.assign(new Error(message),{code,operation,...(providerCode!==undefined?{providerCode}:{})});
}

function readFailure(error,operation){
  const fault=googleFault(error);
  const unauthorized=hasFaultCode(fault,deniedStatuses,deniedReasons)
    ||/\b(?:401|403|PERMISSION_DENIED|UNAUTHENTICATED|FORBIDDEN|UNAUTHORIZED|INVALID_GRANT)\b|permission denied|access denied|not authorized/i.test(fault.text);
  if(unauthorized)return googleError('MAINTAINED_GOOGLE_READ_UNAUTHORIZED',
    'Google denied access to the reviewed slide read.',operation,
    fault.codes.find(code=>deniedStatuses.has(Number(code))||deniedReasons.has(code))??fault.codes[0]);
  const transient=hasFaultCode(fault,retryableStatuses,retryableReasons)
    ||/(?<!\d)-32603(?!\d)|\b(?:INTERNAL|UNAVAILABLE|DEADLINE_EXCEEDED|RESOURCE_EXHAUSTED)\b/.test(fault.text)
    ||/^\s*(?:MCP error[^:]*:\s*)?Internal (?:server )?error\.?\s*$/im.test(fault.text);
  if(transient)return googleError('MAINTAINED_GOOGLE_READ_TRANSIENT',
    'Google Slides did not return this read because the connector or provider was temporarily unavailable.',operation,
    fault.codes.find(code=>retryableStatuses.has(Number(code))||retryableReasons.has(code))
      ??(fault.text.includes('-32603')?-32603:undefined));
  return googleError('MAINTAINED_GOOGLE_READ_FAILED',
    'Google Slides could not complete the reviewed read.',operation,fault.codes[0]);
}

function badObservation(operation){
  return googleError('MAINTAINED_GOOGLE_OBSERVATION_INVALID',
    'Google returned an incomplete or mismatched observation of the requested Slides file.',operation);
}

function connectorPayload(result){
  if(result?.structuredContent!==undefined)return result.structuredContent;
  const content=result?.content?.find(block=>block?.type==='text'&&typeof block.text==='string'&&block.text.trimStart().startsWith('{'));
  try{return content&&JSON.parse(content.text);}catch{return undefined;}
}

const isTransient=error=>error?.code==='MAINTAINED_GOOGLE_READ_TRANSIENT';
const revisionChanged=operation=>googleError('MAINTAINED_GOOGLE_OBSERVATION_CHANGED',
  'The presentation revision or order changed during readback. Inspect the private draft before continuing.',operation);

function checkedPage(page,slideId,operation){
  if(!isObject(page)||page.objectId!==slideId||(page.pageType!=null&&page.pageType!=='SLIDE')
    ||!isObject(page.slideProperties)||(page.pageElements!=null&&!Array.isArray(page.pageElements)))
    throw badObservation(operation);
  // The standalone page endpoint also reports the current presentation
  // revision and optional reader-only metadata. These are not page content.
  const {revisionId,commentsViewMode,layoutProperties,...native}=page;
  return native;
}

function checkedOutline(outline,presentationId,{destination=false}={}){
  if(outline.presentationId!==presentationId||!Array.isArray(outline.slides)
    ||(destination&&!isString(outline.revisionId))
    ||outline.slides.some((slide,index)=>!isString(slide?.objectId)||slide.slideNumber!==index+1)
    ||new Set(outline.slides.map(slide=>slide.objectId)).size!==outline.slides.length)
    throw badObservation('outline');
  return outline;
}

function checkedPageSize(pageSize,operation){
  if([pageSize?.width,pageSize?.height].some(dimension=>!Number.isFinite(dimension?.magnitude)
    ||dimension.magnitude<=0||!['PT','EMU'].includes(dimension.unit)))
    throw badObservation(operation);
  return pageSize;
}

function createGoogleObservations(tools,wait){
  const read=async(operation,invoke)=>{
    for(let attempt=0;;attempt++){
      let observation;
      try{
        const result=await invoke();
        if(result?.isError)throw result;
        observation=connectorPayload(result);
      }catch(error){
        const failure=readFailure(error,operation);
        if(!isTransient(failure)||attempt>=1)throw failure;
        await wait(125);
        continue;
      }
      if(!isObject(observation))throw badObservation(operation);
      return observation;
    }
  };
  const metadata=async(fileId,fields)=>{
    const found=await read('metadata',()=>tools.mcp__codex_apps__google_drive_get_file_metadata({fileId,fields}));
    if(found.id!==fileId)throw badObservation('metadata');
    return found;
  };
  const outline=async(presentationId,options)=>checkedOutline(await read('outline',()=>
    tools.mcp__codex_apps__google_drive_get_presentation_outline({presentation_url:presentationId})),presentationId,options);
  const getPage=(presentationId,slideObjectId)=>read('slide',()=>
    tools.mcp__codex_apps__google_drive_get_slide({presentation_id:presentationId,slide_object_id:slideObjectId}));
  const getPresentation=(presentationId,fields)=>read('presentation',()=>
    tools.mcp__codex_apps__google_drive_get_presentation({presentation_id:presentationId,fields}));

  async function splitPresentation(presentationId,{requirePageSize}){
    const before=await outline(presentationId,{destination:true});
    let header;
    if(requirePageSize){
      header=await getPresentation(presentationId,'presentationId,title,revisionId,pageSize');
      if(header.presentationId!==presentationId)throw badObservation('presentation');
      if(header.revisionId!==before.revisionId||header.title!==before.title)throw revisionChanged('presentation');
      checkedPageSize(header.pageSize,'presentation');
    }
    const pages=[];
    // Keep batches small so the same provider fault does not expand into a
    // burst of simultaneous fallback reads. Return results in outline order.
    for(let start=0;start<before.slides.length;start+=4){
      const observed=await Promise.all(before.slides.slice(start,start+4).map(async({objectId,pageElementCount})=>{
        const page=await getPage(presentationId,objectId);
        if(page.revisionId!=null&&page.revisionId!==before.revisionId)throw revisionChanged('slide');
        if(Number.isInteger(pageElementCount)&&(page.pageElements?.length??0)<pageElementCount)
          throw badObservation('slide');
        return checkedPage(page,objectId,'slide');
      }));
      pages.push(...observed);
    }
    const after=await outline(presentationId,{destination:true});
    if(before.revisionId!==after.revisionId||before.title!==after.title
      ||pages.length!==after.slides.length||after.slides.some((slide,index)=>pages[index].objectId!==slide.objectId))
      throw revisionChanged('outline');
    return {...header,presentationId,title:before.title,revisionId:before.revisionId,slides:pages};
  }

  async function readPresentation(presentationId,fields,{requirePageSize=false}={}){
    let observed;
    try{
      observed=await getPresentation(presentationId,fields);
    }catch(error){
      if(!isTransient(error))throw error;
      return splitPresentation(presentationId,{requirePageSize});
    }
    if(observed.presentationId!==presentationId||!isString(observed.revisionId)||!Array.isArray(observed.slides)
      ||observed.slides.some(slide=>!isString(slide?.objectId))
      ||new Set(observed.slides.map(slide=>slide.objectId)).size!==observed.slides.length)
      throw badObservation('presentation');
    if(requirePageSize)checkedPageSize(observed.pageSize,'presentation');
    return {...observed,slides:observed.slides.map(slide=>checkedPage(slide,slide.objectId,'presentation'))};
  }
  return {metadata,outline,getPage,getPresentation,readPresentation};
}

export function createGoogleMaintainedClient(tools,{wait=waitForGoogle}={}) {
  const titleFields="id,name,mimeType,modifiedTime,shared,permissions(type,role)";
  const {metadata:getMetadata,outline,getPage,getPresentation,readPresentation}=createGoogleObservations(tools,wait);
  const metadata=id=>getMetadata(id,titleFields);
  return {
    async getLibraryOutline(presentationId){
      const [m,observed]=await Promise.all([metadata(presentationId),outline(presentationId)]);
      if(m.mime_type!=='application/vnd.google-apps.presentation')throw new Error('Use an approved native Slides library.');
      return {...observed,modifiedAt:m.modified_time};
    },
    async getLibraryVersion(presentationId){
      const m=await metadata(presentationId);
      if(m.mime_type!=='application/vnd.google-apps.presentation')throw new Error('Use an approved native Slides library.');
      let observed;
      try{
        observed=await getPresentation(presentationId,'presentationId,revisionId');
      }catch(error){
        if(!isTransient(error))throw error;
        observed=await outline(presentationId);
      }
      if(observed.presentationId!==presentationId||(observed.revisionId!=null&&!isString(observed.revisionId)))
        throw badObservation('presentation');
      return {modifiedAt:m.modified_time,revisionId:observed.revisionId??null};
    },
    async getLibrarySlide(presentationId,slideObjectId){
      const page=await getPage(presentationId,slideObjectId);
      checkedPage(page,slideObjectId,'slide');
      return page;
    },
    async assertPrivatePresentation(presentationId){
      const m=await metadata(presentationId);
      if(m.mime_type!=='application/vnd.google-apps.presentation'||m.shared!==false
        ||m.permissions?.length!==1||m.permissions[0].role!=='owner'||m.permissions[0].type!=='user')
        throw Object.assign(new Error('Use the verified owner-only Google Slides draft.'),{code:'MAINTAINED_DESTINATION_PRIVATE_REQUIRED'});
    },
    readPresentation:presentationId=>readPresentation(presentationId,'presentationId,title,revisionId,pageSize,slides'),
    async batch(presentationId,requests,revisionId){
      if(!isString(revisionId))throw badObservation('write-revision');
      try{
        const result=await tools.mcp__codex_apps__google_drive_batch_update_presentation({presentation_id:presentationId,requests,
          write_control:{requiredRevisionId:revisionId}});
        if(result?.isError||!isObject(result?.structuredContent))throw result;
        return result.structuredContent;
      }catch(error){
        throw googleError('MAINTAINED_GOOGLE_WRITE_UNCONFIRMED',
          'Google did not confirm the write. Read the current draft before continuing.',
          'write',googleFault(error).codes[0]);
      }
    },
  };
}

