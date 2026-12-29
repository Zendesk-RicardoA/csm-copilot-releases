import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {SharedPresentationReviews} from '../mcp/shared-presentations.mjs';
import http from 'node:http';
import {readApprovedDesign} from '../shared-presentations/src/design-library.mjs';
import {prepareVerifiedLayoutHandoff} from '../shared-presentations/src/approved-layout-handoff.mjs';
import {digest} from '../shared-presentations/src/review.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
import {inventedSharedInput} from './fixtures/shared-presentation-fixture.mjs';

async function host(t,workflow='meeting_prep',resolvePresenterPortrait){
  let now=Date.now();const dir=await fs.mkdtemp(path.join(os.tmpdir(),'isma-shared-invented-'));
  let {result,input}=inventedSharedInput(workflow);
  const bridge=new SharedPresentationReviews({readBrief:({ownerRef,ref})=>{if(ownerRef!=='invented-owner'||ref!=='invented-brief')throw new Error('Wrong source owner.');return result;},briefExpiry:()=>now+900000,auditDir:dir,now:()=>now,resolvePresenterPortrait});
  t.after(async()=>{bridge.close();await fs.rm(dir,{recursive:true,force:true});});
  const started=await bridge.start({ownerRef:'invented-owner',accountBriefRef:'invented-brief',input});
  return {bridge,dir,started,input,result,setResult:x=>result=x,advance:()=>now+=900001};
}
async function browser(h){
  const open=await fetch(h.started.local_review_url,{redirect:'manual'}),cookie=open.headers.get('set-cookie').split(';')[0],origin=new URL(h.started.local_review_url).origin;
  const get=async(route='/api/review',headers={})=>fetch(origin+route,{headers:{cookie,...headers}});
  const post=async(route,data,extra={})=>fetch(origin+route,{method:'POST',headers:{cookie,origin,'content-type':'application/json',...extra},body:JSON.stringify(data)});
  return {cookie,origin,get,post,d:await(await get()).json()};
}
test('source-bound local review keeps every required slide, rejects source changes and needs separate human draft authorization',async t=>{
  const h=await host(t),b=await browser(h),d=b.d;
  assert.equal(d.scene.slides.length,h.input.selected_roles.length);assert.ok(!d.scene.slides.some(s=>s.role==='reference_divider'));assert.equal(d.proposal.research.interactions.length,1);
  assert.ok(d.proposal.gaps.includes('Recent email content was not read for this account brief.'));
  assert.equal((await b.post('/api/authorize',{contentDigest:d.scene.contentDigest,privateDraftAuthorized:true})).status,409);
  await assert.rejects(h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:d.scene.contentDigest,folderId:'invented-private-folder'}),{code:'PRIVATE_DRAFT_AUTHORIZATION_REQUIRED'});
  assert.equal((await b.post('/api/review',{contentDigest:d.scene.contentDigest,confirmed:true,openedSlides:[d.scene.slides[0].id]})).status,409);
  assert.equal((await b.post('/api/review',{contentDigest:d.scene.contentDigest,confirmed:true,openedSlides:d.scene.slides.map(s=>s.id)})).status,200);
  assert.equal((await h.bridge.status({ownerRef:'invented-owner',reviewRef:h.started.review_ref})).state,'reviewed');
  assert.equal((await b.post('/api/authorize',{contentDigest:d.scene.contentDigest,privateDraftAuthorized:true})).status,200);
  const execution=await h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:d.scene.contentDigest,folderId:'invented-private-folder'});
  assert.equal(execution.native_plan.synthetic,false);assert.equal(execution.authorization.explicit,true);assert.equal(execution.native_plan.externalWrites,0);assert.ok(execution.native_plan.assets.every(a=>a.key!=='s01_slide_8'));
  assert.ok(execution.native_plan.speakerNotes.every(n=>!n.text.includes('invented content only')));
  await assert.rejects(h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:d.scene.contentDigest,folderId:'invented-private-folder'}),{code:'SHARED_DRAFT_ALREADY_REQUESTED'});
});
test('a host-selected presenter photo is included in the exact private review and rejected if its bytes change',async t=>{
  const assets=await fs.mkdtemp(path.join(os.tmpdir(),'isma-invented-portrait-'));
  t.after(()=>fs.rm(assets,{recursive:true,force:true}));
  const portraitPath=path.join(assets,'presenter.png');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM+8AAAAASUVORK5CYII=','base64');
  await fs.writeFile(portraitPath,png,{mode:0o600});
  const portraitDigest=createHash('sha256').update(png).digest('hex');
  const h=await host(t,'meeting_prep',async({ownerRef})=>{
    assert.equal(ownerRef,'invented-owner');
    return portraitPath;
  });
  const b=await browser(h),{proposal,scene}=b.d;
  const scope={ownerRef:'invented-owner',reviewRef:h.started.review_ref};
  const contentDigest=scene.contentDigest;
  assert.equal(contentDigest,digest({proposal,portraitDigest}));
  assert.equal((await h.bridge.status(scope)).contentDigest,contentDigest);
  assert.ok(scene.slides[0].nodes.some(node=>node.url==='data:image/png;base64,'+png.toString('base64')));
  assert.ok(!JSON.stringify(b.d).includes(portraitPath),'The preview does not expose the private asset path.');
  assert.equal((await b.post('/api/preview',{presenterPortraitPath:'/invented/client-choice.png'})).status,422);
  const review={contentDigest,confirmed:true,openedSlides:scene.slides.map(slide=>slide.id)};
  assert.equal((await b.post('/api/review',{...review,contentDigest:digest(proposal)})).status,409);
  assert.equal((await b.post('/api/review',review)).status,200);
  assert.equal((await b.post('/api/authorize',{contentDigest,privateDraftAuthorized:true})).status,200);
  const claim={...scope,contentDigest,folderId:'invented-folder'};
  await fs.appendFile(portraitPath,Buffer.from([0]));
  await assert.rejects(h.bridge.claim(claim),{code:'PRESENTER_PORTRAIT_CHANGED'});
  assert.equal((await(await b.get()).json()).code,'PRESENTER_PORTRAIT_CHANGED');
  assert.deepEqual(await fs.readdir(h.dir),[]);
  await fs.writeFile(portraitPath,png);
  const execution=await h.bridge.claim(claim);
  assert.equal(execution.native_plan.contentDigest,contentDigest);
  assert.deepEqual(execution.native_plan.assets.filter(asset=>asset.privatePresenter).map(asset=>[asset.path,asset.sha256]),[[portraitPath,portraitDigest]]);
});
test('unrecognized owners, expired evidence, forged provenance and account identity are stopped',async t=>{
  const h=await host(t);
  await assert.rejects(h.bridge.status({ownerRef:'another-owner',reviewRef:h.started.review_ref}),{code:'SHARED_REVIEW_UNAVAILABLE'});
  const forged=structuredClone(h.input);forged.recommendations[0].source_refs=['interaction:another-account'];
  await assert.rejects(h.bridge.start({ownerRef:'invented-owner',accountBriefRef:'invented-brief',input:forged}),{code:'RECOMMENDATION_GROUNDING_REQUIRED'});
  const changed=structuredClone(h.input);changed.fields.cover.cover_title='Another invented account';
  await assert.rejects(h.bridge.start({ownerRef:'invented-owner',accountBriefRef:'invented-brief',input:changed}),{code:'ACCOUNT_IDENTITY_CHANGED'});
  const stale=structuredClone(h.result);stale.account_brief.account.display_name='A changed identity';h.setResult(stale);
  const response=await fetch(h.started.local_review_url,{redirect:'manual'});assert.equal(response.status,422);
  h.advance();await assert.rejects(h.bridge.status({ownerRef:'invented-owner',reviewRef:h.started.review_ref}),{code:'SHARED_REVIEW_UNAVAILABLE'});
});
test('loopback review rejects missing sessions, replayed links, cross-origin writes, rebinding and arbitrary files',async t=>{
  const h=await host(t,'renewal_brief'),b=await browser(h);
  assert.equal((await fetch(b.origin+'/api/review')).status,403);
  assert.equal((await fetch(h.started.local_review_url,{redirect:'manual'})).status,403);
  assert.equal((await b.post('/api/review',{}, {origin:'https://invented-attacker.invalid'})).status,403);
  const rebound=await new Promise((resolve,reject)=>{const request=http.get(b.origin+'/api/review',{headers:{host:'invented-attacker.invalid',cookie:b.cookie}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);});
  assert.equal(rebound,403);
  assert.equal((await b.get('/src/local-presentation-review.mjs')).status,404);
  assert.equal((await b.get('/design-assets/renewal/not-an-asset.png')).status,404);
  assert.equal((await b.post('/api/preview',{fields:b.d.proposal.fields,research:{forged:true}})).status,422);
});
test('changing exact wording invalidates the prior content review and its draft authorization',async t=>{
  const h=await host(t,'renewal_brief'),b=await browser(h),p=b.d.proposal;
  await b.post('/api/review',{contentDigest:b.d.scene.contentDigest,confirmed:true,openedSlides:b.d.scene.slides.map(s=>s.id)});
  await b.post('/api/authorize',{contentDigest:b.d.scene.contentDigest,privateDraftAuthorized:true});
  p.fields.focus.header='A revised focus';
  const edited=await b.post('/api/preview',{fields:p.fields,selectedRoles:p.selectedRoles,cardCount:p.cardCount,additionalSupportingSlides:[]});assert.equal(edited.status,200);
  const current=await(await b.get()).json();assert.equal(current.review,null);assert.equal(current.authorization,null);
  await assert.rejects(h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:b.d.scene.contentDigest,folderId:'invented-folder'}),{code:'PRIVATE_DRAFT_AUTHORIZATION_REQUIRED'});
});
test('the native journal is exclusive, rejects content payloads and retains uncertain work until provider verification',async t=>{
  const h=await host(t,'renewal_brief'),b=await browser(h);
  await b.post('/api/review',{contentDigest:b.d.scene.contentDigest,confirmed:true,openedSlides:b.d.scene.slides.map(s=>s.id)});
  await b.post('/api/authorize',{contentDigest:b.d.scene.contentDigest,privateDraftAuthorized:true});
  const e=await h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:b.d.scene.contentDigest,folderId:'invented-folder'});
  const base={ownerRef:'invented-owner',reviewRef:e.review_ref,requestRef:e.draft_request_ref};
  const lease=await h.bridge.journal({...base,operation:'lock'});
  await assert.rejects(h.bridge.journal({...base,operation:'lock'}),{code:'SHARED_BUILD_BUSY'});
  await assert.rejects(h.bridge.journal({...base,operation:'write',leaseToken:lease.lease_token,state:{scope:{},customer_content:'Never persist customer copy'}}),{code:'SHARED_BUILD_JOURNAL_INVALID'});
  const scope={jobKey:e.authorization.jobKey,contentDigest:e.authorization.contentDigest,designDigest:e.authorization.designDigest,actorRef:e.authorization.actorRef,folderId:e.authorization.folderId};
  await h.bridge.journal({...base,operation:'write',leaseToken:lease.lease_token,state:{scope,status:'created',cursor:0,pending:'create-private-presentation'}});
  await assert.rejects(h.bridge.complete({...base,providerVerified:true,artifactDigest:hash('invented-file')}),{code:'SHARED_NATIVE_VERIFICATION_REQUIRED'});
  await h.bridge.journal({...base,operation:'write',leaseToken:lease.lease_token,state:{scope,status:'complete',cursor:100,proof:{ownerOnly:true,slides:e.native_plan.expected.slideCount,editableTextShapes:e.native_plan.expected.editableTextShapes,decorativeImages:e.native_plan.expected.decorativeAssets,sourceNotes:e.native_plan.expected.slideCount}}});
  await assert.rejects(h.bridge.complete({...base,providerVerified:true,artifactDigest:hash('invented-file')}),{code:'SHARED_NATIVE_VERIFICATION_REQUIRED'});
  const fingerprints=Array.from({length:4},(_,i)=>'sha256:'+hash('invented-page-'+i));
  const templateDigest=hash('invented-shared-source');
  const copied=Array.from({length:9},(_,i)=>'invented-copy-'+i);
  const writeAssembly=assembly=>h.bridge.journal({...base,operation:'write_renewal',leaseToken:lease.lease_token,state:{templateDigest,assembly}});
  await assert.rejects(writeAssembly({stage:'ordered',fingerprints,copied}),{code:'SHARED_BUILD_JOURNAL_INVALID'});
  await writeAssembly({stage:'copy_pending',fingerprints});
  await writeAssembly({stage:'copied',fingerprints,copied});
  await writeAssembly({stage:'ordered',fingerprints,copied});
  await h.bridge.journal({...base,operation:'unlock',leaseToken:lease.lease_token});
  await h.bridge.complete({...base,providerVerified:true,artifactDigest:hash('invented-file')});
  const files=await fs.readdir(h.dir);assert.equal(files.some(n=>n.endsWith('.runtime.json')),false);
  const saved=await fs.readFile(path.join(h.dir,files[0]),'utf8');assert.doesNotMatch(saved,/Example Outdoors|invented-folder|presentationId/);
  assert.equal((await h.bridge.status({ownerRef:'invented-owner',reviewRef:h.started.review_ref})).complete.rendered_review_required,true);
});

test('the desktop Google adapter, native writer and ISMA journal complete one verified private operation',async t=>{
  const {executeSharedPresentation}=await import('../shared-presentations/src/host-shared-execution.mjs');
  const h=await host(t,'renewal_brief'),b=await browser(h);
  await b.post('/api/review',{contentDigest:b.d.scene.contentDigest,confirmed:true,openedSlides:b.d.scene.slides.map(s=>s.id)});
  await b.post('/api/authorize',{contentDigest:b.d.scene.contentDigest,privateDraftAuthorized:true});
  const execution=await h.bridge.claim({ownerRef:'invented-owner',reviewRef:h.started.review_ref,contentDigest:b.d.scene.contentDigest,folderId:'invented-folder'});
  const native={presentationId:'invented-native-output',revisionId:'revision_0',title:'Invented private output',pageSize:{width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}},slides:[]};
  let revision=0,creates=0,parents=[],batches=0,copies=0;
  const sourceId='invented-shared-renewal-source';
  const modified='2026-01-01T00:00:00Z';
  const source=Array.from({length:12},(_,i)=>({
    objectId:'source-page-'+(i+1),pageElements:[],slideProperties:{isSkipped:[7,8,9].includes(i+1)},
  }));
  const result=x=>({structuredContent:x});
  const find=id=>native.slides.flatMap(s=>[...s.pageElements,...s.slideProperties.notesPage.pageElements]).find(n=>n.objectId===id);
  const tools={
    mcp__isma__beta_shared_presentation_build_journal:async args=>result(await h.bridge.journal({ownerRef:'invented-owner',reviewRef:args.review_ref,requestRef:args.draft_request_ref,operation:args.operation,leaseToken:args.lease_token,state:args.state})),
    mcp__codex_apps__google_drive_get_file_metadata:async({fileId})=>result({
      id:fileId,mime_type:fileId==='invented-folder'?'application/vnd.google-apps.folder':'application/vnd.google-apps.presentation',
      modified_time:modified,shared:false,permissions:[{role:'owner',type:'user'}],parent_ids:parents,
      webViewLink:'https://docs.google.com/presentation/d/invented-native-output/edit',
    }),
    mcp__codex_apps__google_drive_get_presentation_outline:async({presentation_url})=>{
      assert.equal(presentation_url,sourceId);
      return result({presentationId:sourceId,slides:source.map((s,i)=>({objectId:s.objectId,slideNumber:i+1}))});
    },
    mcp__codex_apps__google_drive_create_file:async args=>{native.title=args.title;creates++;return result({fileId:native.presentationId});},
    mcp__codex_apps__google_drive_update_file:async args=>{parents=[args.addParents];return result({id:native.presentationId});},
    mcp__codex_apps__google_drive_get_presentation:async({presentation_id})=>
      result(presentation_id===sourceId?{presentationId:sourceId}:structuredClone(native)),
    mcp__codex_apps__google_drive_get_slide:async({presentation_id,slide_object_id})=>
      result(structuredClone((presentation_id===sourceId?source:native.slides).find(s=>s.objectId===slide_object_id))),
    mcp__codex_apps__google_drive_batch_update_presentation:async args=>{
      assert.equal(args.presentation_id,native.presentationId);assert.equal(args.write_control.requiredRevisionId,native.revisionId);batches++;
      for(const request of args.requests){
        if(request.createSlide){const id=request.createSlide.objectId;native.slides.push({objectId:id,pageElements:[],slideProperties:{notesPage:{notesProperties:{speakerNotesObjectId:id+'_notes'},pageElements:[{objectId:id+'_notes',shape:{text:{textElements:[]}}}]}}});}
        for(const key of ['createShape','createLine','createImage'])if(request[key]){
          const v=request[key],slide=native.slides.find(s=>s.objectId===v.elementProperties.pageObjectId);
          const node={objectId:v.objectId,...(key==='createShape'?{shape:{text:{textElements:[]}}}:key==='createImage'?{image:{}}:{line:{}})};
          slide.pageElements.push(node);
          if(key==='createImage')assert.equal(args.image_uris,v.url);
        }
        if(request.insertText){const v=request.insertText,n=find(v.objectId);assert.ok(n);n.shape.text.textElements.push({textRun:{content:v.text}});}
        if(request.updateSlidesPosition){
          const {slideObjectIds:[id],insertionIndex}=request.updateSlidesPosition;
          const index=native.slides.findIndex(s=>s.objectId===id);
          native.slides.splice(insertionIndex,0,native.slides.splice(index,1)[0]);
        }
      }
      native.revisionId='revision_'+(++revision);return result({presentationId:native.presentationId});
    }
  };
  const importSlides=async({presentationId,action})=>{
    assert.equal(presentationId,native.presentationId);
    assert.equal(action.sourcePresentationId,sourceId);
    copies++;
    native.slides.push(...action.slides.map(item=>({...structuredClone(source.find(s=>s.objectId===item.slideId)),objectId:'copy-'+item.slideId})));
    native.revisionId='revision_'+(++revision);
  };
  await assert.rejects(executeSharedPresentation({execution,tools,importSlides}),/exact approved renewal presentation ID/);
  assert.equal(creates,0);
  const args={execution,tools,renewalTemplateId:sourceId,importSlides};
  const built=await executeSharedPresentation(args);
  assert.equal(creates,1);assert.ok(batches>1);assert.equal(built.status,'complete');assert.equal(built.proof.ownerOnly,true);assert.equal(built.proof.slides,13);
  assert.equal((await executeSharedPresentation(args)).presentationId,built.presentationId);
  assert.equal(copies,1);
  assert.equal(creates,1);
  assert.deepEqual(native.slides.flatMap((s,i)=>s.slideProperties.isSkipped?[i+1]:[]),[8,9,10]);
  assert.equal(native.slides[3].objectId,execution.native_plan.slideIds[1]);
  await h.bridge.complete({ownerRef:'invented-owner',reviewRef:execution.review_ref,requestRef:execution.draft_request_ref,providerVerified:true,artifactDigest:hash(native.presentationId)});
  assert.equal((await fs.readdir(h.dir)).filter(n=>n.endsWith('.runtime.json')).length,0);
});

test('editing a mapped recommendation updates the complete visible proposal and clears its approval',async t=>{
  const h=await host(t,'renewal_brief'),b=await browser(h),p=b.d.proposal;
  await b.post('/api/review',{contentDigest:b.d.scene.contentDigest,confirmed:true,openedSlides:b.d.scene.slides.map(s=>s.id)});
  await b.post('/api/authorize',{contentDigest:b.d.scene.contentDigest,privateDraftAuthorized:true});
  const target=p.recommendations[0].slide_fields[0];p.fields[target.role][target.field]='Propose one next step';
  const revised=await b.post('/api/preview',{fields:p.fields,selectedRoles:p.selectedRoles,additionalSupportingSlides:p.additionalSupportingSlides,cardCount:p.cardCount});
  assert.equal(revised.status,200);
  const current=await(await b.get()).json();
  assert.equal(current.proposal.recommendations[0].text,'Propose one next step');
  assert.deepEqual(current.proposal.recommendations[0].source_refs,p.recommendations[0].source_refs);
  assert.equal(current.review,null);assert.equal(current.authorization,null);
});

test('the actual bundled browser entry point passes the JavaScript parser',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  execFileSync(process.execPath,['--check',fileURLToPath(new URL('../shared-presentations/public/local-review.js',import.meta.url))]);
});

test('a fresh native snapshot gets a full review window independent of the source cache and still rejects a newer read',async t=>{
  const {BetaError}=await import('../mcp/core.mjs');
  let now=Date.now(),expired=false,latest=null;
  const {result,input}=inventedSharedInput('renewal_brief'),startAt=now;
  const bridge=new SharedPresentationReviews({
    now:()=>now,briefExpiry:()=>startAt+30_000,currentReceipt:()=>latest,
    readBrief:()=>{if(expired)throw new BetaError('MEETING_PREP_BRIEF_UNAVAILABLE','Temporary source cache expired.');return result;},
    auditDir:path.join(os.tmpdir(),'unused-invented-review-window')
  });t.after(()=>bridge.close());
  const started=await bridge.start({ownerRef:'invented-owner',accountBriefRef:'invented-brief',input});
  assert.equal(started.expires_at,startAt+15*60_000);
  now+=31_000;expired=true;
  const b=await browser({started});
  assert.equal(b.d.proposal.accountName,result.account_brief.account.display_name);
  assert.equal((await b.post('/api/review',{contentDigest:b.d.scene.contentDigest,confirmed:true,openedSlides:b.d.scene.slides.map(s=>s.id)})).status,200);
  latest={content_digest:hash('newer invented brief')};
  assert.equal((await b.get()).status,422);
  latest=null;now=startAt+15*60_000+1;
  await assert.rejects(bridge.status({ownerRef:'invented-owner',reviewRef:started.review_ref}),{code:'SHARED_REVIEW_UNAVAILABLE'});
});
test('an unavailable or expired source cannot start a new review or extend an old one',async t=>{
  const {result,input}=inventedSharedInput('renewal_brief'),now=Date.now();
  const bridge=new SharedPresentationReviews({readBrief:()=>result,briefExpiry:()=>now-1,now:()=>now,auditDir:os.tmpdir()});t.after(()=>bridge.close());
  await assert.rejects(bridge.start({ownerRef:'invented-owner',accountBriefRef:'invented-brief',input}),{code:'SHARED_ACCOUNT_EVIDENCE_REQUIRED'});
});
