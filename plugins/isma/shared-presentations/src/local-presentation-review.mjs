// Loopback-only private review. Customer text stays in this process memory.
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readApprovedDesign} from './design-library.mjs';
import {prepareVerifiedLayoutHandoff,readPresenterPortrait} from './approved-layout-handoff.mjs';
import {nativeEditor,sceneFromPlan} from './native-preview.mjs';
import {PrototypeError} from './fixtures.mjs';
import {deckLocale} from './deck-language.mjs';
import {performanceSlideReview,unreviewedPerformanceSlides,validatePerformanceSlideOmissions} from './performance-slide-review.mjs';
const page={width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}};
const fail=(code,message,status=409)=>{throw new PrototypeError(code,message,status);};
const exportStages=new Set(['content','maintained_import','apps_script_copy_queued','translation']);
function phaseAnchorsFor(plan,proposal) {
  const anchors={};
  for(const [index,target] of plan.expected.fieldTargets.entries()){
    const phase=target.additionalIndex>=0?proposal.additionalSupportingSlides[target.additionalIndex]?.phase
      :/^(?:phase_detail|supporting_metric):phase_([1-4])$/.exec(target.role)?.[1];
    if(phase)anchors[phase]=plan.slideIds[index];
  }
  return anchors;
}

function verifiedDraftLink(result) {
  let link;
  try{link=new URL(result?.url);}catch{}
  if(link?.origin!=='https://docs.google.com'||!/^\/presentation\/d\/[A-Za-z0-9_-]+(?:\/|$)/.test(link.pathname)||link.username||link.password)
    fail('PRIVATE_EXPORT_RESULT_REQUIRED','The export did not return a verified private Google Slides link.');
  return {url:link.href};
}
export async function startLocalPresentationReview({proposal,assertCurrent,now=()=>Date.now(),expiresAt=now()+15*60_000,onReview=()=>{},previewOnly=false,sourceSnapshotAt=null,presenterPortraitPath,presenterPortraitSha256,maintainedLibrary:configuredMaintainedLibrary,exportPrivateDraft}) {
  let current=structuredClone(proposal),review=null,authorization=null,complete=null,claimed=false;
  const maintainedLibrary=proposal.workflow==='meeting_prep'?configuredMaintainedLibrary:undefined;
  const directExport=typeof exportPrivateDraft==='function';
  let exportState='ready',exportStage,libraryBusy=false;
  const exportSnapshot=()=>directExport?{privateExport:{state:exportState,
    ...(exportState==='in_progress'&&exportStage?{stage:exportStage}:{})}}:{};
  const scope={accountId:proposal.accountId,sourceDigest:proposal.sourceVersion};
  const entry=randomBytes(32).toString('base64url'),cookie=randomBytes(32).toString('base64url');
  let entryUsed=false,origin;
  const presenter=presenterPortraitPath&&proposal.workflow==='meeting_prep'?{
    presenterPortraitPath,
    presenterPortraitSha256:readPresenterPortrait(presenterPortraitPath,presenterPortraitSha256).sha256
  }:undefined;
  const compile=draft=>prepareVerifiedLayoutHandoff(draft,page,scope,presenter);
  const editor=()=>{
    const result=nativeEditor(current);
    if(current.workflow==='meeting_prep')result.performanceSlides=performanceSlideReview(current.research.core,current.trendData,current.deckLocale);
    return result;
  };
  const plan=()=>{
    if(maintainedLibrary&&(current.librarySlideDecisions?.some(item=>item.include)||current.additionalSupportingSlides?.some(item=>item.role.startsWith('maintained_'))))
      fail('MAINTAINED_MODE_CONFLICT','Clear the bundled sample slides when using the maintained library.');
    return compile(current);
  };
  plan();
  if(proposal.deckLocale&&maintainedLibrary)maintainedLibrary.bindDeckLocale(deckLocale(proposal.deckLocale));
  function assertOpen(){if(now()>=expiresAt)fail('SHARED_REVIEW_EXPIRED','This private review expired. Resume it from the current account brief.');}
  async function active(){assertOpen();await assertCurrent();}
  function update(draft) {
    if(claimed)fail('SHARED_BUILD_PENDING','Reconcile the existing build before changing this version.');
    if(!draft||Object.keys(draft).some(k=>!['fields','selectedRoles','additionalSupportingSlides','cardCount','librarySlideDecisions','layoutVariants','performanceSlideOmissions'].includes(k)))fail('SHARED_REVIEW_INPUT_INVALID','Edit only the displayed wording and slide choices.',422);
    const next={...current,...structuredClone(draft)};
    validatePerformanceSlideOmissions(next.performanceSlideOmissions);
    const fieldValue=(proposal,target)=>{
      const values=Number.isInteger(target.additional_index)
        ?proposal.additionalSupportingSlides?.[target.additional_index]?.fields
        :proposal.fields?.[target.role];
      return values?.[target.field]??'';
    };
    next.recommendations=current.recommendations.map(recommendation=>{
      const values=recommendation.slide_fields.map(target=>fieldValue(next,target));
      if(recommendation.slide_fields.every((target,index)=>fieldValue(current,target)===values[index]))return recommendation;
      return {...recommendation,text:values.join(' ').replace(/\s+/g,' ').trim()};
    });
    // Recompile before replacing the current reviewed content.
    if(maintainedLibrary&&(next.librarySlideDecisions?.some(item=>item.include)||next.additionalSupportingSlides?.some(item=>item.role.startsWith('maintained_'))))
      fail('MAINTAINED_MODE_CONFLICT','Use the library search to select maintained slides.');
    if(compile(next).contentDigest!==plan().contentDigest){maintainedLibrary?.invalidate();current=next;review=null;authorization=null;complete=null;}
  }
  const server=http.createServer(async(req,res)=>{
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try{
      if(req.headers.host!==new URL(origin).host)fail('LOCAL_HOST_REQUIRED','Open this private review from its original local address.',403);
      const url=new URL(req.url,origin);
      const readExportStatus=directExport&&req.method==='GET'&&url.pathname==='/api/export-status';
      // Reading the outcome of an authorized export does not require checking
      // the account brief again. It still uses the original private session.
      if(readExportStatus)assertOpen();
      else await active();
      if(req.method==='GET'&&url.pathname==='/open/'+entry&&!entryUsed){
        const maxAge=Math.max(1,Math.ceil((expiresAt-now())/1000));
        entryUsed=true;res.writeHead(303,{'Set-Cookie':'isma_local_review='+cookie+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+maxAge,Location:'/'});return res.end();
      }
      const cookies=req.headers.cookie?.split(';').map(x=>x.trim())||[];
      if(!cookies.includes('isma_local_review='+cookie))fail('PRIVATE_REVIEW_REQUIRED','Open the current private review link from ISMA.',403);
      if(req.headers.origin&&req.headers.origin!==origin)fail('LOCAL_ORIGIN_REQUIRED','Use the private review page.',403);
      if(req.method==='POST'&&req.headers.origin!==origin)fail('LOCAL_ORIGIN_REQUIRED','Use the private review page.',403);
      if(previewOnly&&req.method==='POST')fail('PREVIEW_ONLY','This dated prototype is for visual feedback. Use fresh native evidence and the supported ISMA review before authorizing a draft.',403);
      if(readExportStatus)return json(200,{...exportSnapshot(),complete});
      const body=async()=>{if(!req.headers['content-type']?.startsWith('application/json'))fail('JSON_REQUIRED','Use a structured review request.',415);let value='';for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>300000)fail('CONTENT_TOO_LARGE','Split this complete content into a separate review; nothing was shortened.',413);}try{return JSON.parse(value);}catch{fail('JSON_INVALID','The review request could not be read.',422);}};
      if(req.method==='GET'&&url.pathname==='/api/review')return json(200,{proposal:current,editor:editor(),scene:sceneFromPlan(plan(),current.workflow,{inlineAssets:true}),review,authorization,complete,previewOnly,sourceSnapshotAt,...exportSnapshot(),maintainedLibrary:maintainedLibrary?.snapshot()});
      if(req.method==='POST'&&url.pathname==='/api/preview'){update(await body());return json(200,{proposal:current,editor:editor(),scene:sceneFromPlan(plan(),current.workflow,{inlineAssets:true}),maintainedLibrary:maintainedLibrary?.snapshot()});}
      if(maintainedLibrary&&req.method==='POST'&&url.pathname.startsWith('/api/maintained-library/')){
        const input=await body();
        if(claimed)fail('SHARED_BUILD_PENDING','Finish the current private draft before changing the library selection.');
        if(directExport&&libraryBusy)fail('MAINTAINED_OPERATION_BUSY','Wait for the current library step to finish.');
        const baseRevision=plan().contentDigest;
        const libraryActions={
          '/api/maintained-library/search':()=>maintainedLibrary.search(),
          '/api/maintained-library/review':()=>maintainedLibrary.review({baseRevision,choices:input.choices,emptyReason:input.emptyReason}),
          '/api/maintained-library/approve':()=>maintainedLibrary.approve({baseRevision,reviewDigest:input.reviewDigest,confirmed:input.confirmed}),
        };
        if(!Object.hasOwn(libraryActions,url.pathname))fail('NOT_FOUND','This library action is unavailable.',404);
        libraryBusy=true;
        try{
          const snapshot=await libraryActions[url.pathname]();
          review=null;authorization=null;
          return json(200,snapshot);
        }finally{libraryBusy=false;}
      }
      if(req.method==='POST'&&url.pathname==='/api/review'){
        const input=await body();
        if(directExport&&claimed)fail('SHARED_BUILD_PENDING','Check the existing private export before changing its review.');
        const reviewedPlan=plan();
        if(input.contentDigest!==reviewedPlan.contentDigest||input.confirmed!==true||!Array.isArray(input.openedSlides)
          ||reviewedPlan.slideIds.some(id=>!input.openedSlides.includes(id)))fail('COMPLETE_REVIEW_REQUIRED','Open every selected slide and review the evidence, recommendations and exact wording first.');
        const omissions=unreviewedPerformanceSlides(current);
        if(omissions.length)fail('AVAILABLE_PERFORMANCE_OMITTED','Include the available evidence slides or explain their omission in Slide options.');
        const libraryDigest=maintainedLibrary?.approvalDigest(reviewedPlan.contentDigest);
        review={contentDigest:reviewedPlan.contentDigest,...(libraryDigest?{libraryDigest}:{}),reviewedAt:now(),gates:['account_evidence','recommendations','customer_content','slide_selection']};
        authorization=null;onReview(review);return json(200,{review});
      }
      if(req.method==='POST'&&url.pathname==='/api/authorize'){
        const input=await body();
        if(directExport){
          if(claimed)fail('SHARED_BUILD_ALREADY_CLAIMED','Use the current private export. Check its result before attempting another draft.');
          if(libraryBusy)fail('MAINTAINED_OPERATION_BUSY','Wait for the current library step to finish.');
        }
        const reviewedPlan=plan(),{contentDigest}=reviewedPlan;
        if(input.contentDigest!==contentDigest||review?.contentDigest!==contentDigest||input.privateDraftAuthorized!==true)fail('PRIVATE_DRAFT_AUTHORIZATION_REQUIRED','Review this exact version before authorizing a private Google Slides draft.');
        if(maintainedLibrary&&review.libraryDigest!==maintainedLibrary.approvalDigest(contentDigest))fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','The maintained slide selection changed. Review the current deck.');
        authorization={contentDigest,...(review.libraryDigest?{libraryDigest:review.libraryDigest}:{}),authorizedAt:now(),expiresAt};
        if(!directExport)return json(200,{status:'private_draft_authorized',contentDigest});
        const job={
          plan:reviewedPlan,authorization:{...authorization,explicit:true},maintainedLibrary,
          phaseAnchors:phaseAnchorsFor(reviewedPlan,current),
          onProgress:progress=>{if(exportStages.has(progress?.stage))exportStage=progress.stage;},
        };
        claimed=true;
        exportState='in_progress';
        json(202,{status:'draft_action_pending',contentDigest,...exportSnapshot()});
        void Promise.resolve().then(()=>exportPrivateDraft(job)).then(exported=>{
          complete=verifiedDraftLink(exported);
          exportState='complete';
        }).catch(()=>{
          exportState='needs_reconciliation';
        });
        return;
      }
      if(req.method==='GET'&&url.pathname.startsWith('/design-assets/')){
        const match=/^\/design-assets\/(meeting|renewal)\/([A-Za-z0-9_]+)\.png$/.exec(url.pathname);
        if(!match)fail('ASSET_NOT_FOUND','This shared asset is unavailable.',404);
        const {artwork}=readApprovedDesign(match[1]==='meeting'?'meeting_prep':'renewal_brief');
        if(!artwork.assets.some(a=>a.key===match[2]))fail('ASSET_NOT_FOUND','This shared asset is unavailable.',404);
        const bytes=await readFile(new URL('../designs/'+match[1]+'-assets/'+match[2]+'.png',import.meta.url));res.writeHead(200,{'Content-Type':'image/png'});return res.end(bytes);
      }
      const files={'/':['local-review.html','text/html; charset=utf-8'],'/local-review.js':['local-review.js','text/javascript; charset=utf-8'],'/evidence-view.js':['evidence-view.js','text/javascript; charset=utf-8'],'/interaction-timeline.js':['interaction-timeline.js','text/javascript; charset=utf-8'],'/native-canvas.js':['native-canvas.js','text/javascript; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],...Object.fromEntries(['tokens.css','ZendeskSans-Regular.woff2','ZendeskSans-Medium.woff2','ZendeskMono-Regular.woff2','InterVariable.woff2'].map(name=>['/assets/'+name,['assets/'+name,name.endsWith('.css')?'text/css; charset=utf-8':'font/woff2']]))};
      if(req.method==='GET'&&files[url.pathname]){const [name,type]=files[url.pathname],bytes=await readFile(new URL('../public/'+name,import.meta.url));res.writeHead(200,{'Content-Type':type});return res.end(bytes);}
      return json(404,{code:'NOT_FOUND',message:'This local review route is unavailable.'});
    }catch(e){json(e.status||e.statusCode||422,{code:e.code||'LOCAL_REVIEW_FAILED',message:e.code?e.message:'The private review could not complete. Return to ISMA.'});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});server.unref();
  origin='http://127.0.0.1:'+server.address().port;
  const timer=setTimeout(()=>server.close(),Math.max(1,expiresAt-now()));timer.unref();
  return {url:origin+'/open/'+entry,expiresAt,
    status:async()=>{await active();return {state:previewOnly?'preview_only':complete?'draft_created':claimed?'draft_action_pending':authorization?'private_draft_authorized':review?'reviewed':'in_review',
      contentDigest:plan().contentDigest,review,privateDraftAuthorized:!!authorization,expiresAt,complete,...exportSnapshot()};},
    claim:async({contentDigest})=>{if(previewOnly)fail('PREVIEW_ONLY','A prototype preview cannot authorize or create a draft.',403);await active();if(directExport)fail('PRIVATE_EXPORT_BUTTON_REQUIRED','Use the private export button to authorize and create this draft.');if(complete||claimed)fail('SHARED_BUILD_ALREADY_CLAIMED','Use the existing draft operation; do not create another deck.');
      const claimedPlan=plan();
      if(authorization?.contentDigest!==contentDigest||claimedPlan.contentDigest!==contentDigest)fail('PRIVATE_DRAFT_AUTHORIZATION_REQUIRED','Review and authorize this exact version in the private page.');
      if(maintainedLibrary&&authorization.libraryDigest!==maintainedLibrary.approvalDigest(contentDigest))fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Review the current maintained slides.');
      claimed=true;return {plan:claimedPlan,authorization:structuredClone(authorization)};},
    complete:async value=>{if(previewOnly)fail('PREVIEW_ONLY','A prototype preview cannot record draft completion.',403);if(directExport)fail('PRIVATE_EXPORT_BUTTON_REQUIRED','The private export button verifies the completed draft.');if(!claimed)fail('SHARED_BUILD_NOT_CLAIMED','Claim the reviewed draft operation first.');if(maintainedLibrary){const imported=await maintainedLibrary.finishImport();if(imported.reviewDigest!==authorization.libraryDigest)fail('MAINTAINED_SLIDE_REVIEW_REQUIRED','Verify the approved library imports before completing the draft.');}complete=value;},
    close:()=>{clearTimeout(timer);server.close();current=null;review=null;authorization=null;complete=null;}
  };
}
