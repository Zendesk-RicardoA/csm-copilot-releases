import {renderCanvas} from './native-canvas.js';
import {interactionTimeline,interactionDate} from './interaction-timeline.js';
import {renderEvidenceResearch,evidenceRows,evidenceTable,readableGap} from './evidence-view.js';
const $=id=>document.getElementById(id);
const state={proposal:null,scene:null,editor:null,slide:0,review:null,visited:new Set(),busy:false,previewOnly:false};
function el(tag,text,className){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
async function api(route,data){const r=await fetch(route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const d=await r.json();if(!r.ok)throw new Error(d.message||'This review could not complete.');return d;}
async function action(fn){if(state.busy)return;state.busy=true;$('error').hidden=true;try{await fn();}catch(e){$('error').textContent=e.message;$('error').hidden=false;}finally{state.busy=false;controls();}}
const exportLocked=()=>!!state.privateExport&&state.privateExport.state!=='ready';
function controls(){const complete=state.scene&&state.visited.size===state.scene.slides.length&&(!state.maintainedLibrary||state.maintainedLibrary.review?.approved);$('review-progress').textContent=state.visited.size+' of '+(state.scene?.slides.length||0)+' slides opened';$('review-confirm').disabled=state.previewOnly||state.busy||exportLocked()||!complete;$('approve').disabled=state.previewOnly||state.busy||exportLocked()||!complete||!$('review-confirm').checked;$('create-private').disabled=state.previewOnly||state.busy||exportLocked()||!state.review;const picker=$('slide-layout-select');if(picker)picker.disabled=state.busy||exportLocked()||!state.scene;$('supporting-submit').disabled=state.previewOnly||state.busy||exportLocked()||!state.scene||!!state.complete;$('refresh-preview').disabled=exportLocked();}
function invalidate(){state.review=null;$('create-private').hidden=false;$('message').hidden=true;$('review-confirm').checked=false;$('creation-state').textContent='Review this changed version before creating its private draft.';controls();}
function renderMaintainedLibrary(){
  const library=state.maintainedLibrary,form=$('maintained-choices');
  $('maintained-search').hidden=!library;
  if(!library)return;
  form.hidden=!library.candidates;
  $('maintained-empty-reason').value=library.review?.emptyReason||'';
  const chosen=new Map(library.review?.selections.map(item=>[item.candidateRef,item.reason]));
  $('maintained-results').replaceChildren(...(library.candidates||[]).map(item=>{
    const row=el('div'), label=el('label',undefined,'check'),select=el('input');
    const reason=el('input'),reasonLabel=el('label','Why this supports the phase');
    select.type='checkbox';select.name='maintained-candidate';select.value=item.candidateRef;select.checked=chosen.has(item.candidateRef);
    reason.type='text';reason.id='reason-'+item.candidateRef;reason.value=chosen.get(item.candidateRef)||'';reasonLabel.htmlFor=reason.id;
    reason.disabled=!select.checked;reason.required=select.checked;
    select.addEventListener('change',()=>{reason.disabled=!select.checked;reason.required=select.checked;});
    label.append(select,el('span',item.title+' · '+item.sourceLabel+' · slide '+item.slideNumber+' · phase '+item.phase));
    row.append(label,reasonLabel,reason);return row;
  }));
  const review=library.review,area=$('maintained-review');
  area.replaceChildren();
  if(!review)return;
  area.append(el('h3',review.approved?'Approved maintained slides':'Review the maintained slides'));
  if(review.emptyReason)area.append(el('p',review.emptyReason));
  for(const item of review.selections){
    const details=el('details');
    details.append(el('summary',item.title+' · '+item.sourceLabel+' · slide '+item.slideNumber),
      el('p','Placement: '+item.anchor+' · '+item.reason),el('p','Source updated '+item.modifiedAt+' · '+item.sourceLanguage,'helper'));
    for(const entry of item.sourceText){
      details.append(el('p',entry.text));
      if(entry.replacement)details.append(el('p',entry.replacement,'notice'));
    }
    area.append(details);
  }
  if(!review.approved){
    const label=el('label',undefined,'check'), checkbox=el('input'),approve=el('button','Approve library slides','button primary');
    checkbox.type='checkbox';approve.disabled=true;
    checkbox.addEventListener('change',()=>{approve.disabled=!checkbox.checked;});
    approve.addEventListener('click',()=>action(async()=>{
      state.maintainedLibrary=await api('/api/maintained-library/approve',{reviewDigest:review.reviewDigest,confirmed:checkbox.checked});
      invalidate();renderMaintainedLibrary();
    }));
    label.append(checkbox,el('span','I reviewed this selection, its placement and its wording.'));
    area.append(label,approve);
  }
}
$('search-maintained').addEventListener('click',()=>action(async()=>{
  state.maintainedLibrary=await api('/api/maintained-library/search',{});invalidate();renderMaintainedLibrary();
}));
$('maintained-choices').addEventListener('submit',event=>{
  event.preventDefault();
  action(async()=>{
    const choices=[...event.target.querySelectorAll('input[name="maintained-candidate"]:checked')].map(input=>({
      candidateRef:input.value,reason:$('reason-'+input.value).value
    }));
    state.maintainedLibrary=await api('/api/maintained-library/review',{choices,emptyReason:$('maintained-empty-reason').value});
    invalidate();renderMaintainedLibrary();
  });
});
function renderResearch() {
  const p=state.proposal;
  $('account-name').textContent=p.accountDisplayLabel||p.accountName;
  $('review-heading').textContent=(p.accountDisplayLabel||p.accountName)+' · '+(p.workflow==='meeting_prep'?'Meeting preparation':'Renewal conversation');
  const language=$('deck-language');
  language.hidden=!p.deckLocale;
  if(p.deckLocale)language.textContent='Deck language · '+new Intl.DisplayNames(['en'],{type:'language'}).of(p.deckLocale);
  const timeline=interactionTimeline(p.research);
  $('conversation-basis').textContent='Built from the selected account evidence and '+timeline.length+' returned interaction'+(timeline.length===1?'':'s')+'.';
  $('evidence-status').textContent=p.gaps.length+' source gaps or decisions to confirm · Expand the supporting sections below when needed.';
  renderEvidenceResearch($('source-sections'),p.research);
  $('interactions-heading').textContent='Recent interactions ('+timeline.length+')';
  $('gaps-heading').textContent='Source gaps and decisions to confirm ('+p.gaps.length+')';
  $('interactions').replaceChildren(...timeline.map(i=>{
    const item=el('article',undefined,'interaction'),details=el('details');
    const labels={goal:'Goal',pain_point:'Pain point',constraint:'Constraint',priority:'Priority',proposed_action:'Proposed action',commitment:'Commitment',open_question:'Open question'};
    item.append(el('p',interactionDate(i.date)+' · '+i.kind,'eyebrow'),el('h3',i.title));
    if(i.summary&&i.summary!==i.title)item.append(el('p',i.summary));
    details.append(el('summary',i.findings.length?'Call analysis ('+i.findings.length+' findings)':'Source details'));
    for(const r of i.records){
      if(i.findings.length){details.append(el('h4',labels[r.details.category]||'Finding'),el('p',r.summary));}
      const metadata=Object.fromEntries(Object.entries(r.details||{}).filter(([key])=>key!=='summary'));
      const source=el('details');source.append(el('summary','Source and recorded commitments'),evidenceTable(['Detail','Returned evidence'],evidenceRows(metadata)),el('p',r.grounding,'helper'));details.append(source);
    }
    item.append(details);return item;
  }));
  if(!timeline.length)$('interactions').append(el('p','No recent interactions were returned in this source read.'));
  $('gaps-list').replaceChildren(...p.gaps.map(g=>el('li',readableGap(g))));
  const decisions=p.librarySlideDecisions||[];
  $('library-decisions').replaceChildren(...(decisions.length?[evidenceTable(['Explanation','Phase','Choice','Reason'],decisions.map(item=>[
    state.editor?.roles.find(role=>role.role===item.role)?.label||item.role.replace('maintained_',''),String(item.phase),item.include?'Include':'Omit',item.reason
  ]))]:[]));
  $('library-section').hidden=!decisions.length;
  renderRecommendations();renderMaintainedLibrary();
}
function renderRecommendations() {
  const p=state.proposal;
  $('recommendations').replaceChildren(...p.recommendations.map((r,i)=>{
    const item=el('article');
    const sources=r.source_refs.map(ref=>p.evidence.find(e=>e.id===ref)?.source||'Reviewed source').join('; ');
    item.append(el('h3','Proposal '+(i+1)),el('p',r.text),el('p','Evidence: '+sources,'helper'));
    return item;
  }));
}
function nav(){
  const s=state.scene,p=state.proposal;
  if(s)$('slide-count').textContent=s.slides.length+' slides';
  if(s)$('slide-nav').replaceChildren(...s.slides.map((slide,i)=>{
    const b=el('button',String(i+1).padStart(2,'0')+' · '+slide.label);
    b.addEventListener('click',()=>{if(state.scene){state.slide=i;renderSlide();$('native-preview').scrollIntoView({block:'center'});}});
    return b;
  }));
  $('slide-options').replaceChildren(...state.editor.roles.filter(r=>r.optional).map(role=>{
    const group=el('div'),label=el('label',undefined,'check'),checkbox=el('input');
    const decision=p.librarySlideDecisions?.find(item=>item.role===role.role);
    const performance=state.editor.performanceSlides?.find(item=>item.role===role.role);
    checkbox.type='checkbox';checkbox.disabled=state.previewOnly||exportLocked()||performance?.available===false;checkbox.checked=p.selectedRoles.includes(role.role);
    label.append(checkbox,el('span',role.label));group.append(label);
    if(performance?.available===false)group.append(el('p',performance.reason));
    let reason;
    if(performance?.available&&!checkbox.checked){
      const caption=el('label','Why this available slide is omitted'),input=el('textarea');
      input.readOnly=state.previewOnly||exportLocked();input.value=p.performanceSlideOmissions?.[role.role]||'';
      input.rows=2;input.id='performance-reason-'+role.role;caption.htmlFor=input.id;
      input.addEventListener('input',()=>{
        p.performanceSlideOmissions??={};p.performanceSlideOmissions[role.role]=input.value;
        invalidate();state.scene=null;$('preview-state').textContent='Refresh to review the changed evidence-slide decision.';
      });
      group.append(caption,input);reason=input;
    }
    if(decision){
      const caption=el('label','Why this explanation helps, or why it is omitted'),input=el('textarea');
      input.readOnly=state.previewOnly||exportLocked();input.value=decision.reason;input.rows=3;input.required=true;input.id='reason-'+role.role;caption.htmlFor=input.id;
      input.addEventListener('input',()=>{decision.reason=input.value;invalidate();state.scene=null;$('preview-state').textContent='Refresh to review the changed slide decision.';});
      group.append(caption,input);reason=input;
    }
    checkbox.addEventListener('change',()=>{
      p.selectedRoles=state.editor.roles.filter(r=>r.role===role.role?checkbox.checked:p.selectedRoles.includes(r.role)).map(r=>r.role);
      if(!checkbox.checked)delete p.layoutVariants?.[role.role];
      if(performance&&checkbox.checked)delete p.performanceSlideOmissions?.[role.role];
      if(performance&&!checkbox.checked){
        state.visited.clear();invalidate();state.scene=null;nav();controls();
        $('preview-state').textContent='Explain this choice, then refresh the preview.';
        $('performance-reason-'+role.role)?.focus();
        return;
      }
      if(decision){
        decision.include=checkbox.checked;decision.reason='';reason.value='';
        if(checkbox.checked&&!p.fields[role.role])p.fields[role.role]=structuredClone(role.sealedFields);
        state.visited.clear();invalidate();state.scene=null;
        $('preview-state').textContent='Explain this changed choice, then refresh the preview.';reason.focus();
      }else action(async()=>{state.visited.clear();invalidate();await refresh();});
    });
    return group;
  }));
}
async function refresh(p=state.proposal){
  state.scene=null;controls();
  const d=await api('/api/preview',{
    fields:p.fields,selectedRoles:p.selectedRoles,additionalSupportingSlides:p.additionalSupportingSlides,
    cardCount:p.cardCount,librarySlideDecisions:p.librarySlideDecisions,layoutVariants:p.layoutVariants,
    performanceSlideOmissions:p.performanceSlideOmissions
  });
  state.proposal=d.proposal;state.maintainedLibrary=d.maintainedLibrary;renderMaintainedLibrary();renderRecommendations();state.scene=d.scene;state.editor=d.editor;
  state.slide=Math.min(state.slide,d.scene.slides.length-1);nav();renderSlide();
}

function walkthroughLayout(){
  return state.editor?.supportingLayouts?.find(layout=>layout.role==='workflow_walkthrough');
}

function configureWalkthrough(){
  const layout=walkthroughLayout(),panel=$('supporting-slide-controls');
  panel.hidden=!layout||state.previewOnly||!!state.complete;
  panel.open=false;
  const form=$('supporting-slide-form');
  const controls=(panel.hidden?[]:layout.fields).map(({key,label})=>{
    const row=el('div'),caption=el('label',label),input=el('textarea');
    input.id='walkthrough-'+key;input.name=key;input.rows=2;input.required=true;
    caption.htmlFor=input.id;row.append(caption,input);
    return row;
  });
  $('supporting-fields').replaceChildren(...controls);
  form.reset();
}

$('supporting-slide-form').addEventListener('input',event=>event.target.setCustomValidity?.(''));
$('supporting-slide-form').addEventListener('submit',event=>{
  event.preventDefault();
  const layout=walkthroughLayout(),form=event.currentTarget;
  if(!layout||state.busy||!state.scene||state.previewOnly||state.complete)return;
  const reason=form.elements.namedItem('reason');
  const textControls=layout.fields.map(({key})=>form.elements.namedItem(key));
  const blank=[reason,...textControls].find(input=>!input.value.trim());
  if(blank){
    blank.setCustomValidity('Enter wording for this field.');
    blank.reportValidity();
    return;
  }
  const fields=Object.fromEntries(layout.fields.map(({key},i)=>[key,textControls[i].value]));
  const phase=Number(form.elements.namedItem('phase').value);
  action(async()=>{
    const previousScene=state.scene,index=state.proposal.additionalSupportingSlides.length;
    const candidate={...state.proposal,additionalSupportingSlides:[
      ...state.proposal.additionalSupportingSlides,{role:layout.role,phase,reason:reason.value,fields},
    ]};
    try{
      await refresh(candidate);
    }catch(error){
      state.scene=previousScene;
      renderSlide();
      throw error;
    }
    state.visited.clear();
    invalidate();
    const added=state.scene.slides.findIndex(slide=>slide.role===layout.role&&slide.fieldTarget?.additionalIndex===index);
    if(added>=0)state.slide=added;
    renderSlide();
    $('supporting-slide-controls').open=false;
    form.reset();
    $('selected-slide').tabIndex=-1;
    $('selected-slide').focus();
  });
});

function renderLayoutPicker(slide,role){
  const area=$('slide-layout');
  area.replaceChildren();
  const options=role?.layoutVariants||[];
  area.hidden=!options.length;
  if(area.hidden)return;
  const proposal=state.proposal,index=slide.fieldTarget?.additionalIndex??-1;
  const supporting=index>=0?proposal.additionalSupportingSlides[index]:null;
  const choice=(supporting?supporting.layoutVariant:proposal.layoutVariants?.[slide.role])||'';
  if(state.previewOnly){
    area.append(el('p','Slide layout · '+(options.find(option=>option.id===choice)?.label||'Original'),'helper'));
    return;
  }
  const label=el('label','Slide layout'),picker=el('select');
  picker.id='slide-layout-select';label.htmlFor=picker.id;
  for(const {id,label:text} of [{id:'',label:'Original'},...options]){
    const option=el('option',text);option.value=id;picker.append(option);
  }
  picker.value=choice;
  picker.addEventListener('change',()=>{
    if(!state.scene||state.busy){picker.value=choice;return;}
    action(async()=>{
      const previousScene=state.scene,previousVariants=proposal.layoutVariants;
      const selected=picker.value;
      if(supporting){
        if(selected)supporting.layoutVariant=selected;
        else delete supporting.layoutVariant;
      }else{
        const variants={...previousVariants};
        if(selected)variants[slide.role]=selected;
        else delete variants[slide.role];
        proposal.layoutVariants=variants;
      }
      state.visited.clear();invalidate();picker.disabled=true;
      try{
        await refresh();
      }catch(error){
        if(supporting){
          if(choice)supporting.layoutVariant=choice;
          else delete supporting.layoutVariant;
        }else if(previousVariants===undefined)delete proposal.layoutVariants;
        else proposal.layoutVariants=previousVariants;
        state.proposal=proposal;state.scene=previousScene;renderSlide();
        throw error;
      }
    }).then(()=>$('slide-layout-select')?.focus());
  });
  area.append(label,picker);
}

function renderSlide(){
  const s=state.scene.slides[state.slide];
  state.visited.add(s.id);
  $('selected-slide').textContent=(state.slide+1)+' / '+state.scene.slides.length+' · '+s.label;
  const canvas=$('native-preview');
  canvas.lang=state.proposal.deckLocale||'en';
  renderCanvas(s,canvas);
  $('preview-state').textContent='Layout preview. Final text wrapping is checked in Google Slides.';
  [...$('slide-nav').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.slide)));
  $('field-editors').replaceChildren();
  const role=state.editor.roles.find(r=>r.role===s.role)||state.editor.supportingLayouts?.find(r=>r.role===s.role)||state.editor.referenceRole;
  renderLayoutPicker(s,role);
  const values=s.fieldTarget?.additionalIndex>=0?state.proposal.additionalSupportingSlides[s.fieldTarget.additionalIndex].fields:state.proposal.fields[s.role];
  for(const f of role.fields){
    const l=el('label',f.label),t=el('textarea');
    t.value=(f.readOnly?s.renderedFields?.[f.key]:undefined)??values[f.key]??'';
    t.rows=Math.max(2,Math.min(5,Math.ceil(t.value.length/75)));
    t.readOnly=state.previewOnly||exportLocked()||!!f.readOnly;l.htmlFor='field-'+f.key;t.id=l.htmlFor;
    t.addEventListener('input',()=>{
      values[f.key]=t.value;state.visited.delete(s.id);state.scene=null;invalidate();
      $('preview-state').textContent='Refresh this changed slide to check fit.';
    });
    $('field-editors').append(l,t);
  }
  controls();
}
$('next-slide').addEventListener('click',()=>{if(state.scene){state.slide=Math.min(state.slide+1,state.scene.slides.length-1);renderSlide();}});
$('previous-slide').addEventListener('click',()=>{if(state.scene){state.slide=Math.max(0,state.slide-1);renderSlide();}});
$('refresh-preview').addEventListener('click',()=>action(refresh));$('review-confirm').addEventListener('change',controls);
$('approve').addEventListener('click',()=>action(async()=>{const d=await api('/api/review',{contentDigest:state.scene.contentDigest,confirmed:$('review-confirm').checked,openedSlides:[...state.visited]});state.review=d.review;$('message').textContent='This complete version is reviewed. You can now authorize its private Google Slides draft.';$('message').hidden=false;}));
function renderPrivateExport(){
  const status=state.privateExport?.state;
  if(!status||status==='ready')return;
  $('create-private').hidden=true;
  const message=$('creation-state'),link=$('open-private-draft');
  if(status==='in_progress')message.textContent={
    maintained_import:'Copying the reviewed library slides…',
    translation:'Checking the translation and layout…',
    apps_script_copy_queued:'Waiting for the private Apps Script copy…',
  }[state.privateExport.stage]??'Creating and checking the private Google Slides draft…';
  else if(status==='needs_reconciliation')message.textContent='Check the current private export before starting another draft.';
  else if(status==='complete'&&state.complete?.url){
    message.textContent='The private draft is ready. Open it to review the finished slides.';
    link.href=state.complete.url;link.hidden=false;
  }
  document.querySelectorAll('#maintained-search button,#maintained-search input,#slide-options input,#slide-options textarea,#field-editors textarea').forEach(element=>{element.disabled=true;});
}

async function followPrivateExport(initial){
  function show(snapshot){
    state.privateExport=snapshot?.privateExport??{state:'needs_reconciliation'};
    state.complete=snapshot?.complete??null;
    renderPrivateExport();
  }
  show(initial);
  let missedReads=0;
  while(state.privateExport.state==='in_progress'){
    await new Promise(resolve=>setTimeout(resolve,1500));
    try{
      show(await api('/api/export-status'));
      missedReads=0;
    }catch{
      if(++missedReads>1)show(null);
    }
  }
}

$('create-private').addEventListener('click',()=>action(async()=>{
  const direct=!!state.privateExport;
  if(direct){
    $('create-private').disabled=true;
    $('creation-state').textContent='Creating and checking the private Google Slides draft…';
  }
  let result;
  try{
    result=await api('/api/authorize',{contentDigest:state.review.contentDigest,privateDraftAuthorized:true});
  }catch(error){
    if(!direct)throw error;
    result=await api('/api/export-status').catch(()=>null);
    if(result?.privateExport?.state==='ready'){
      $('creation-state').textContent='Review the exact version before creating its private draft.';
      throw error;
    }
  }
  if(direct){await followPrivateExport(result);return;}
  $('creation-state').textContent='Private draft authorized. Return to your ISMA chat to finish creating it.';
  $('create-private').hidden=true;
}));
action(async()=>{await document.fonts.load('400 16px Inter');await document.fonts.load('700 16px Inter');const d=await api('/api/review');Object.assign(state,d);if(d.review){state.visited=new Set(d.scene.slides.map(s=>s.id));$('review-confirm').checked=true;}renderResearch();configureWalkthrough();nav();renderSlide();$('evidence-status').after(document.querySelector('.review-grid'));if(d.previewOnly){$('message').textContent='Private prototype for visual feedback · source snapshot '+(d.sourceSnapshotAt||'date not returned')+'.';$('message').hidden=false;$('create-private').hidden=true;$('creation-state').textContent='Share your feedback in the ISMA chat.';document.querySelector('.review-panel').hidden=true;document.querySelector('.editor').hidden=true;document.querySelector('.slide-settings').hidden=true;document.querySelector('.connection').textContent='Private local prototype · Visual feedback';}if(!d.previewOnly&&d.privateExport)await followPrivateExport(d);else if(d.complete){$('create-private').hidden=true;$('creation-state').textContent='The private draft is ready in your ISMA chat. Open it and review every rendered slide.';}else if(d.authorization){$('create-private').hidden=true;$('creation-state').textContent='Private draft authorized. Return to your ISMA chat to finish creating it.';}});


function resizeCanvas(){const c=$('native-preview').firstElementChild;if(c)c.style.transform='scale('+($('native-preview').clientWidth/720)+')';}
new ResizeObserver(resizeCanvas).observe($('native-preview'));

// Navigation changes only the visible position; it grants no review approval.
document.querySelector('.step').addEventListener('click',()=>$('native-preview').scrollIntoView({block:'center'}));
