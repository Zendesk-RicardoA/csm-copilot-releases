// Compiles a complete, code-owned native design. No Google client, credentials or writes.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {PrototypeError,accountFor} from './fixtures.mjs';
import {digest} from './review.mjs';
import Native from './native-contract-runtime.mjs';
import {deckLocale,deckLanguage,formatDeckMonth,formatDeckNumber,localizedTemplateText,deckTemplateWording} from './deck-language.mjs';
import {buildNativeTrendUpdates,ticketTrendBand} from './native-trends.mjs';
import {readApprovedDesign,APPROVED_DESIGN_VERSION,APPROVED_SOURCE_VERSION} from './design-library.mjs';
import {dynamicTextModel,materialMetricChanges,PRESENTATION_QUALITY_VERSION,supportingSlideLayout,roadmapCardLayout,meetingSamplePeerLayout} from './presentation-quality.mjs';
import {buildPeerComparisonSlide} from './renewal-peer-slide.mjs';
import {projectPeerBenchmark} from './peer-benchmark-projection.mjs';

const clone=structuredClone;
const textFields=s=>s.nodes.filter(n=>n.field&&n.text&&!/_series$/.test(n.field)).map(n=>n.field);
const pt=d=>d?.unit==='EMU'?d.magnitude/12700:d?.unit==='PT'?d.magnitude:NaN;
const fail=(code,message)=>{throw new PrototypeError(code,message,422);};
const frame=n=>{
  const t=n.transform,w=n.size.width.magnitude,h=n.size.height.magnitude;
  const x=[t.translateX,t.translateX+w*t.scaleX,t.translateX+h*t.shearX,t.translateX+w*t.scaleX+h*t.shearX];
  const y=[t.translateY,t.translateY+w*t.shearY,t.translateY+h*t.scaleY,t.translateY+w*t.shearY+h*t.scaleY];
  return {leftPt:Math.min(...x),topPt:Math.min(...y),widthPt:Math.max(...x)-Math.min(...x),heightPt:Math.max(...y)-Math.min(...y)};
};
const compactPeriod=(period,locale)=>formatDeckMonth(period,locale);
// Google-created shapes have 7.19843 pt native insets on every edge (measured
// from the invented output). REST cannot set them. Preserve source content
// coordinates by compensating the transparent text frame, never its font.
function textFrame(n,slideRole) {
  const b=frame(n),i=n.text.insets||{left:7.19843,right:7.19843,top:7.19843,bottom:7.19843};
  if(slideRole==='cover'&&n.field==='cover_title')b.heightPt=Math.max(b.heightPt,120);
  return {size:n.size,transform:{scaleX:(b.widthPt+14.39686-i.left-i.right)/n.size.width.magnitude,
    scaleY:(b.heightPt+14.39686-i.top-i.bottom)/n.size.height.magnitude,shearX:0,shearY:0,
    translateX:b.leftPt+i.left-7.19843,translateY:b.topPt+i.top-7.19843,unit:'PT'}};
}
import {OPTIONAL_LAYOUT_ROLES,SUPPORTING_LAYOUT_ROLES,DEMO_ONLY_PRESENTER_ARTWORK,MAINTAINED_LAYOUT_PHASES,maintainedDecisionIssue,slideLayoutVariantIssue} from './layout-policy.mjs';
const allowedSupporting=new Set(SUPPORTING_LAYOUT_ROLES),optional=new Set(OPTIONAL_LAYOUT_ROLES);

function supportingTemplate(design,supportingSlides,role) {
  return supportingSlides.find(slide=>slide.role===role)||design.slides.find(slide=>slide.role===role);
}

function validateFields(slide,values,defaults,{cardCount=null,layoutVariant,locale}={}) {
  const required=textFields(slide);
  if(!values || Object.keys(values).length!==required.length || required.some(k=>!Object.hasOwn(values,k))) fail('DESIGN_FIELD_COVERAGE','Keep every selected native field. Missing or extra copy cannot be silently ignored.');
  const {nodes}=fitRenewalOpportunityCards(slide,values,cardCount);
  for(const node of nodes.filter(n=>required.includes(n.field))) {
    const value=values[node.field];
    const card=/^card_(\d+)\./.exec(node.field);if(cardCount&&card&&Number(card[1])>cardCount){if(value!==null&&typeof value!=='string')fail('NATIVE_COPY_REQUIRED','Keep omitted card wording empty or explicit.');continue;}
    if(typeof value!=='string'||!value.trim()||value.length>1500||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail('NATIVE_COPY_REQUIRED','Supply complete text for '+slide.role+'.'+node.field+'.');
    const limit=Native.maxCharacters(slide.role.split(':')[0],node.field);
    if(limit && value.length>limit) fail('CONTENT_FIT_RISK','Revise '+slide.role+'.'+node.field+' to fit its approved field. Nothing was shortened.');
    if(layoutVariant)continue;
    const box=frame(node);
    if(slide.role==='cover'&&node.field==='cover_title') box.heightPt=Math.max(box.heightPt,120);
    // The imported source was inspected visually. Changed copy must also pass the
    // shared conservative estimate; the builder never shrinks the accepted font.
    const renderedValue=node.field.startsWith('period_label_')?compactPeriod(value,locale):value;
    // Read-only baseline values and periods are replaced from the measured
    // source during hydration; stale editor placeholders never reach the slide.
    const sourceDerived=slide.role==='baseline'&&/^baseline_(?:value|period)_\d$/.test(node.field);
    const geometry=textGeometry(node,box);
    if(!sourceDerived && value!==defaults?.[node.field] && node.field!=='header' && geometry.fontSizePt && Native.textFitIssue(renderedValue,{...geometry,
      ...(!['progress','opportunities','focus'].includes(slide.role)?{textInsetPt:Math.max(node.text.insets?.left??7.19843,node.text.insets?.right??7.19843)}:{}),
      ...(node.nativeLayout?.contract==='investigation-left-area-v1'?{textInsetPt:node.nativeLayout.textInsetPt}:{})})) {
      fail('CONTENT_FIT_RISK','Check the complete wording in '+slide.role+'.'+node.field+' against its native frame.');
    }
  }
}

function applyLayoutVariant(slide,fields,layoutVariant) {
  if(layoutVariant==='T-BAND')return ticketTrendBand(slide);
  if(layoutVariant==='S-CARDS')return roadmapCardLayout(slide);
  return layoutVariant?supportingSlideLayout(slide,fields,layoutVariant):slide;
}

function volumeSeriesLabels(trend,locale) {
  const format=value=>formatDeckMonth(value,locale,{year:true});
  const range=periods=>format(periods[0])+'–'+format(periods.at(-1));
  return {current_series_label:range(trend.periods),prior_series_label:range(trend.priorYear.periods)};
}

function validateSlideVariants(proposal,design,locale) {
  const issue=slideLayoutVariantIssue(proposal);
  if(issue)fail('SUPPORTING_LAYOUT_VARIANT_INVALID',issue);
  const fullWidthChart=proposal.layoutVariants?.volume_trend==='T-BAND';
  const trend=fullWidthChart?(proposal.trendData?.primary||proposal.trendData?.volume):null;
  if(fullWidthChart){
    if(Native.trendIssue(trend,'volume')||trend?.periods?.length!==12||trend?.priorYear?.periods?.length!==12)
      fail('COMPLETE_VOLUME_COMPARISON_REQUIRED','Use twelve aligned months and their prior-year comparison for the full-width chart.');
    if(trend.insights?.length>3)
      fail('SUPPORTING_LAYOUT_CONTENT_REQUIRED','Use the original chart layout to keep all takeaways. The full-width chart has room for three.');
  }
  const variants=[
    ...Object.entries(proposal.layoutVariants||{}).map(([role,layoutVariant])=>({role,layoutVariant,fields:proposal.fields[role]})),
    ...proposal.additionalSupportingSlides.filter(item=>item.layoutVariant!==undefined),
  ];
  for(const {role,layoutVariant,fields} of variants){
    const original=design.slides.find(slide=>slide.role===role);
    const slide=applyLayoutVariant(original,fields,layoutVariant);
    const band=layoutVariant==='T-BAND',seriesCopy=band?{
      ...volumeSeriesLabels(trend,locale),summary_value:trend.summaryValue,summary_change:trend.summaryChange,
      ...Object.fromEntries((trend.insights||[]).map((text,index)=>['insight_'+(index+1),text])),
    }:{};
    for(const node of slide.nodes.filter(n=>n.text)){
      const value=band&&Number.isInteger(node.trendPeriodIndex)
        ?compactPeriod(trend.periods[node.trendPeriodIndex],locale)
        :band&&node.field==='scale_note'?undefined
        :node.displayText??seriesCopy[node.series?.target??node.field]??fields[node.field];
      if(value&&Native.textFitIssue(value,{...frame(node),fontSizePt:node.text.style.fontSize.magnitude,
        textInsetPt:Math.max(node.text.insets?.left??0,node.text.insets?.right??0),
        lineSpacingPct:node.text.paragraphStyle.lineSpacing||100,
        spaceAbovePt:node.text.paragraphStyle.spaceAbove?.magnitude||0,
        spaceBelowPt:node.text.paragraphStyle.spaceBelow?.magnitude||0}))
        fail('CONTENT_FIT_RISK','Check the complete wording in '+role+'.'+(node.field||node.series?.target)+' against the chosen layout.');
    }
  }
}

export function validateApprovedLayoutDraft(profileId,input) {
  if(input?.synthetic!==true || input.productionAuthorized!==false || input.schemaVersion!=='approved-layout-demo-v1') fail('SYNTHETIC_LAYOUT_REQUIRED','This prototype accepts invented layout-test data only.');
  const account=accountFor(profileId,input.accountId),loaded=readApprovedDesign(input.workflow),{design,defaults,designDigest,supportingSlides}=loaded;
  const locale=input?.deckLocale===undefined?undefined:deckLocale(input.deckLocale);
  if(input.accountName!==account.name || input.designDigest!==designDigest || input.designVersion!==APPROVED_DESIGN_VERSION || input.sourceVersion!==APPROVED_SOURCE_VERSION) fail('DESIGN_REVIEW_CHANGED','The account, source or design changed. Review the current proposal.');
  const roles=design.slides.map(s=>s.role),selected=input.selectedRoles;
  if(!Array.isArray(selected)||new Set(selected).size!==selected.length||selected.some(r=>!roles.includes(r))||selected.join('|')!==roles.filter(r=>selected.includes(r)).join('|')||roles.some(r=>!optional.has(r)&&!selected.includes(r))) fail('DESIGN_ROLE_COVERAGE','Preserve the reviewed role order and all four phases. Optional metric and supporting slides may be explicitly omitted.');
  if(!input.fields||Object.keys(input.fields).length!==roles.length||roles.some(r=>!Object.hasOwn(input.fields,r))) fail('DESIGN_FIELD_COVERAGE','Keep the complete source field inventory, including explicitly omitted roles.');
  for(const s of design.slides) validateFields(s,input.fields[s.role],defaults[s.role],{layoutVariant:input.layoutVariants?.[s.role],locale});
  const extra=input.additionalSupportingSlides;
  if(!Array.isArray(extra)||extra.length>24) fail('SUPPORTING_LAYOUT_REQUIRED','Keep every supporting slide explicit; excess content needs a reviewed split.');
  for(const item of extra) {
    const slide=supportingTemplate(design,supportingSlides,item?.role);
    if(!slide||!allowedSupporting.has(item.role)||!Number.isInteger(item.phase)||item.phase<1||item.phase>4||typeof item.reason!=='string'||!item.reason.trim()) fail('SUPPORTING_LAYOUT_REQUIRED','Select an approved supporting layout, phase and reason.');
    validateFields(slide,item.fields,defaults[item.role],{layoutVariant:item.layoutVariant,locale});
  }
  if(input.workflow==='renewal_brief' && (!Number.isInteger(input.cardCount)||input.cardCount<1||input.cardCount>3)) fail('RENEWAL_CARD_COUNT','Select one to three linked opportunity and focus cards.');
  if(!Array.isArray(input.evidence)||input.evidence.length<1||input.evidence.some(e=>e.state!=='synthetic'||typeof e.text!=='string'||!e.text.trim())||!Array.isArray(input.gaps)||input.gaps.some(g=>typeof g!=='string')) fail('SYNTHETIC_EVIDENCE_REQUIRED','Keep the invented evidence and visible source gaps with the reviewed draft.');
  validateSlideVariants(input,design,locale);
  return {...loaded,proposal:clone(input)};
}

function seriesBinding(design,defaults) {
  const binding={roles:{},slides:{}};
  for(const slide of design.slides) {
    const id=slide.role.replaceAll(':','_');binding.roles[slide.role]={nativeSlideId:id};binding.slides[id]={fields:{}};
    for(const n of slide.nodes.filter(n=>n.series)) {
      const field=binding.slides[id].fields[n.series.field]??={renderer:'series',seriesTargets:{}};
      const geometry={...frame(n),...(n.kind==='line'?{lineDirectionX:Math.sign(n.transform.scaleX)||1,lineDirectionY:Math.sign(n.transform.scaleY)||1,inherentWidthPt:n.size.width.magnitude,inherentHeightPt:n.size.height.magnitude}:{})};
      const text=defaults[slide.role]?.['series.'+n.series.field+'.'+n.series.target];if(text) geometry.text=text;
      field.seriesTargets[n.series.target]={geometry};
    }
  }
  return binding;
}
function move(n,g) {
  n.transform={scaleX:g.widthPt/n.size.width.magnitude,scaleY:g.heightPt/n.size.height.magnitude,shearX:0,shearY:0,translateX:g.leftPt,translateY:g.topPt,unit:'PT'};
  if(n.kind==='line') {
    if(g.lineDirectionX<0){n.transform.scaleX*=-1;n.transform.translateX+=g.widthPt;}
    if(g.lineDirectionY<0){n.transform.scaleY*=-1;n.transform.translateY+=g.heightPt;}
  }
}
function textGeometry(node,box=frame(node)) {
  return {...box,fontSizePt:node.text.style.fontSize?.magnitude,
    lineSpacingPct:node.text.paragraphStyle.lineSpacing||100,
    spaceAbovePt:node.text.paragraphStyle.spaceAbove?.magnitude||0,
    spaceBelowPt:node.text.paragraphStyle.spaceBelow?.magnitude||0};
}

function fitRenewalOpportunityCards(slide,fields,cardCount) {
  if(slide.role!=='opportunities')return slide;
  let nodes;
  for(const card of slide.cards.slice(0,cardCount??slide.cards.length)){
    const panel=slide.nodes.find(node=>node.key===card.panelKey);
    const data=slide.nodes.find(node=>node.field==='card_'+card.index+'.what_the_data_shows');
    const impact=slide.nodes.find(node=>node.field==='card_'+card.index+'.customer_impact_opportunity');
    const dataCopy=fields[data.field],impactCopy=fields[impact.field];
    if(typeof dataCopy!=='string'||typeof impactCopy!=='string')continue;
    const dataBox=frame(data),impactBox=frame(impact),panelBox=frame(panel);
    const geometry=textGeometry(data,dataBox);
    if(!Native.textFitIssue(dataCopy,geometry))continue;
    // Keep every approved word and size the frame within the existing card.
    const heightPt=Math.ceil(Native.textHeightPt(dataCopy,geometry))+2;
    const minimumGap=3;
    const topPt=Math.max(impactBox.topPt,dataBox.topPt+heightPt+minimumGap);
    const bottomPt=Math.min(impactBox.topPt+impactBox.heightPt,panelBox.topPt+panelBox.heightPt);
    const nextImpact={...impactBox,topPt,heightPt:bottomPt-topPt};
    if(nextImpact.heightPt<=0||Native.textFitIssue(impactCopy,textGeometry(impact,nextImpact)))continue;
    nodes??=clone(slide.nodes);
    move(nodes.find(node=>node.key===data.key),{...dataBox,heightPt});
    move(nodes.find(node=>node.key===impact.key),nextImpact);
  }
  return nodes?{...slide,nodes}:slide;
}

function hydrate(slide,proposal,updates,locale) {
  const nodes=clone(slide.nodes),remove=new Set(),overrides={};
  const spanish=locale&&deckLanguage(locale)==='es';
  if(slide.sourceContextNoteKey&&proposal.synthetic===false)overrides[slide.sourceContextNoteKey]=spanish
    ?'Tickets creados al mes, sin contar los de AI Agents ni los previos a la atención.'
    :'Tickets created per month, excluding AI Agent and pre-agent tickets.';
  if(slide.role==='volume_trend'&&(proposal.synthetic===false||slide.layoutVariant==='T-BAND')){
    const trend=slide.layoutVariant==='T-BAND'
      ?proposal.trendData.primary||proposal.trendData.volume:proposal.trendData.volume;
    const labels=volumeSeriesLabels(trend,locale);
    [0,2,4,6,8,10,11].forEach((value,i)=>{labels['period_label_'+(i+1)]=trend.periods[value];});
    for(const node of nodes){
      if(node.field==='scale_note')remove.add(node.key);
      if(Number.isInteger(node.trendPeriodIndex))overrides[node.key]=compactPeriod(trend.periods[node.trendPeriodIndex],locale);
      else if(Object.hasOwn(labels,node.field))overrides[node.key]=labels[node.field];
    }
  }
  const verifiedSpeed=slide.role==='speed_quality_trend'&&proposal.synthetic===false;
  const frt=proposal.trendData?.frt,csat=proposal.trendData?.csat;
  const singleSpeed=verifiedSpeed&&(!frt||!csat);
  const speedInsights=verifiedSpeed?(frt?.insights||csat?.insights||[]):[];
  if(verifiedSpeed){
    // Leave only measured panels and legend entries from the approved exemplar.
    for(const n of nodes){
      if(/^s06_slide_(?:7|9[0-3])$/.test(n.key)
        ||!frt&&/^s06_slide_(?:8|9)$/.test(n.key)||!csat&&/^s06_slide_1[01]$/.test(n.key)
        ||!speedInsights.length&&/^s06_slide_[456]$/.test(n.key))remove.add(n.key);
    }
  }
  for(const n of nodes.filter(n=>n.series&&!remove.has(n.key))) {
    if(verifiedSpeed){
      const {field,target}=n.series;
      if(/^insight_[1-5]$/.test(target)){
        const insight=speedInsights[Number(target.at(-1))-1];
        if(!insight){remove.add(n.key);continue;}
        if(Native.textFitIssue(insight,textGeometry(n,frame(n))))
          fail('CONTENT_FIT_RISK','Shorten the reviewed speed or quality takeaway to fit the approved panel.');
        overrides[n.key]=insight;
        continue;
      }
      const qualityGrid=field==='frt_series'&&/^line_[34]$/.test(target);
      if(qualityGrid&&!csat||!qualityGrid&&(field==='frt_series'&&!frt||field==='csat_series'&&!csat)){
        remove.add(n.key);
        continue;
      }
      if(qualityGrid&&!frt)continue;
    }
    const update=updates[n.series.field]?.updates[n.series.target];
    if(!update) fail('NATIVE_SERIES_COVERAGE','Every native chart target needs a current value or explicit omission.');
    if(update.remove) remove.add(n.key);else {move(n,update);if(update.text!==undefined) overrides[n.key]=update.text;}
  }
  // End-point and reference values can converge. Keep every label and the
  // accepted font, moving a colliding reference label into free plot space.
  for(const field of ['frt_series','csat_series']) {
    const labels=nodes.filter(n=>n.series?.field===field&&!remove.has(n.key)&&['start_value','end_value','average_label','top_performer_label'].includes(n.series.target));
    const occupied=labels.filter(n=>!['average_label','top_performer_label'].includes(n.series.target)).map(frame);
    const offset=field==='frt_series'?6:2;
    occupied.push(...nodes.filter(n=>n.series?.field===field&&!remove.has(n.key)&&(/^point_/.test(n.series.target)||/^line_/.test(n.series.target)&&Number(n.series.target.slice(5))>offset)).map(frame));
    const points=nodes.filter(n=>n.series?.field===field&&/^point_/.test(n.series.target)&&!remove.has(n.key)).map(frame);
    if(!points.length)continue;
    const left=Math.min(...points.map(b=>b.leftPt)),right=Math.max(...points.map(b=>b.leftPt+b.widthPt));
    const overlaps=(a,b)=>a.leftPt<b.leftPt+b.widthPt+1&&a.leftPt+a.widthPt+1>b.leftPt&&a.topPt<b.topPt+b.heightPt+1&&a.topPt+a.heightPt+1>b.topPt;
    for(const n of labels.filter(n=>['average_label','top_performer_label'].includes(n.series.target))) {
      const b=frame(n),xs=[b.leftPt,left+(right-left-b.widthPt)/2,left+8,right-b.widthPt-8];
      // The inspected v3 exemplar stores both charts' grids under frt_series:
      // line_1/2 bound reply time; line_3/4 bound CSAT. Never derive a plot from
      // arbitrary lines or from the other metric's grid.
      const gridKeys=field==='frt_series'?['line_1','line_2']:['line_3','line_4'];
      const grids=slide.nodes.filter(n=>n.series?.field==='frt_series'&&gridKeys.includes(n.series.target)).map(frame);
      const ys=[b.topPt,...(grids.length?[Math.max(...grids.map(g=>g.topPt+g.heightPt))-b.heightPt-3]:[])];
      const candidates=ys.flatMap(y=>xs.map(x=>({...b,leftPt:x,topPt:y})));
      const target=candidates.find(c=>c.leftPt>=left&&c.leftPt+c.widthPt<=right&&!occupied.some(o=>overlaps(c,o)));
      if(!target)fail('CHART_LABEL_FIT_REQUIRED','Keep every chart label visible. This series needs a reviewed label layout.');
      n.transform.translateX+=target.leftPt-b.leftPt;n.transform.translateY+=target.topPt-b.topPt;occupied.push(frame(n));
    }
  }
  if(singleSpeed)for(const n of nodes){
    if(remove.has(n.key))continue;
    if(n.series&&!/^insight_/.test(n.series.target)||/^s06_slide_(?:8|9|10|11)$/.test(n.key))
      n.transform.translateY+=frt?61:-61;
  }
  const bars=slide.role==='baseline'?nodes.filter(n=>/^baseline_bar_\d$/.test(n.field)).sort((a,b)=>a.field.localeCompare(b.field)):slide.miniChart?slide.miniChart.bars.map(key=>nodes.find(n=>n.key===key)):[];
  if(bars.length) {
    const values=proposal.trendData.volume.values.slice(-6),boxes=bars.map(frame),bottom=Math.max(...boxes.map(b=>b.topPt+b.heightPt)),maxHeight=bottom-Math.min(...boxes.map(b=>b.topPt)),maximum=Math.max(...values.filter(v=>v!==null),1);
    bars.forEach((n,i)=>{
      const box=boxes[i],v=values[i];
      const periodField=slide.role==='baseline'?'baseline_period_'+(i+1):slide.miniChart.periods[i];
      const periodNode=nodes.find(node=>node.field===periodField);
      if(periodNode)overrides[periodNode.key]=compactPeriod(proposal.trendData.volume.periods.slice(-6)[i],locale);
      if(v===null) remove.add(n.key);else move(n,{...box,topPt:bottom-(v/maximum)*maxHeight,heightPt:Math.max(v===0?0.01:2,(v/maximum)*maxHeight)});
      const key=slide.role==='baseline'?nodes.find(n=>n.field==='baseline_value_'+(i+1))?.key:nodes.find(n=>n.field===slide.miniChart.values[i])?.key;
      if(key){overrides[key]=v===null?(spanish?'Sin datos':'Not measured'):formatDeckNumber(v,locale,{maximumFractionDigits:1});const label=nodes.find(n=>n.key===key);label.transform.translateY=(v===null?bottom:frame(n).topPt)-15;}
    });
  }
  if(slide.cards) {
    const count=proposal.cardCount,first=frame(nodes.find(n=>n.key===slide.cards[0].panelKey)),last=frame(nodes.find(n=>n.key===slide.cards[2].panelKey)),gap=frame(nodes.find(n=>n.key===slide.cards[1].panelKey)).leftPt-first.leftPt-first.widthPt;
    const left=(first.leftPt+last.leftPt+last.widthPt-(first.widthPt*count+gap*(count-1)))/2;
    slide.cards.forEach((card,i)=>{const delta=left+i*(first.widthPt+gap)-frame(nodes.find(n=>n.key===card.panelKey)).leftPt;card.nodes.forEach(key=>{if(i>=count)remove.add(key);else nodes.find(n=>n.key===key).transform.translateX+=delta;});});
    const footer=slide.footer.slice().sort((a,b)=>frame(nodes.find(n=>n.key===a.key)).leftPt-frame(nodes.find(n=>n.key===b.key)).leftPt);
    const targets=footer.slice(0,3).map(f=>frame(nodes.find(n=>n.key===f.key)).leftPt);
    for(const f of footer) {const n=nodes.find(n=>n.key===f.key);if(f.label==='CALL PLAN') remove.add(f.key);else n.transform.translateX=targets[['PROGRESS','OPPORTUNITIES','FOCUS'].indexOf(f.label)];}
  }
  return {nodes:nodes.filter(n=>!remove.has(n.key)),overrides};
}

export function prepareApprovedLayoutHandoff(profileId,input,pageSize) {
  return compileLayout(validateApprovedLayoutDraft(profileId,input),pageSize);
}

/** Desktop-only source-bound path. The web routes still accept invented data only. */
export function validateVerifiedLayoutDraft(input,scope) {
  const loaded=readApprovedDesign(input?.workflow),{design,defaults,designDigest,supportingSlides}=loaded;
  const locale=input?.deckLocale===undefined?undefined:deckLocale(input.deckLocale);
  if(input?.schemaVersion!=='isma-native-research-projection-v1'||input.synthetic!==false||input.productionAuthorized!==false
    ||!scope?.accountId||input.accountId!==scope.accountId||input.sourceVersion!==scope.sourceDigest
    ||input.designDigest!==designDigest||input.designVersion!==APPROVED_DESIGN_VERSION)fail('ISMA_SOURCE_SCOPE_CHANGED','Use the current same-account desktop evidence and shared design.');
  if(input.workflow==='meeting_prep'&&input.fields?.cover?.cover_title!==(input.accountDisplayLabel||input.accountName))fail('ACCOUNT_IDENTITY_CHANGED','Keep the verified account or explicitly selected presentation label on this private deck.');
  const libraryIssue=maintainedDecisionIssue(input);
  if(libraryIssue)fail('MAINTAINED_SLIDE_DECISION_REQUIRED',libraryIssue);
  if(locale&&deckLanguage(locale)==='es'&&input.librarySlideDecisions?.some(item=>item.include))
    fail('MAINTAINED_LANGUAGE_MISMATCH','Review a Spanish source or translated copy in the maintained slide library. The bundled reference slides are in English.');
  const roles=design.slides.map(s=>s.role),selected=input.selectedRoles;
  if(!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||selected.some(r=>!roles.includes(r))
    ||selected.join('|')!==roles.filter(r=>selected.includes(r)).join('|')||roles.some(r=>!optional.has(r)&&!selected.includes(r)))
    fail('DESIGN_ROLE_COVERAGE','Keep the complete reviewed role order and all required phases.');
  if(!input.fields||Object.keys(input.fields).length!==roles.length||roles.some(r=>!Object.hasOwn(input.fields,r)))fail('DESIGN_FIELD_COVERAGE','Keep the full field inventory and explicit slide omissions.');
  function preserveLibrary(slide,values){
    if(!MAINTAINED_LAYOUT_PHASES[slide.role]||!values)return;
    const generated=new Set([...(slide.miniChart?.values||[]),...(slide.miniChart?.periods||[])]);
    for(const [key,value]of Object.entries(values))if(!generated.has(key)&&value!==defaults[slide.role]?.[key])
      fail('MAINTAINED_COPY_CHANGED','Keep maintained product wording intact. Put account-specific explanations on a phase or supporting slide.');
  }
  for(const slide of design.slides) {
    preserveLibrary(slide,input.fields[slide.role]);
    if(slide.role==='peer_comparison'&&selected.includes(slide.role)){
      if(!input.meetingPeerBenchmark)
        fail('PEER_BENCHMARK_EVIDENCE_REQUIRED','Select a verified peer comparison or omit this slide.');
      continue;
    }
    if(selected.includes(slide.role))validateFields(slide,input.fields[slide.role],defaults[slide.role],{
      cardCount:input.workflow==='renewal_brief'?input.cardCount:null,layoutVariant:input.layoutVariants?.[slide.role],locale});
    else if(input.fields[slide.role]!==null)validateFields(slide,input.fields[slide.role],defaults[slide.role],{cardCount:input.workflow==='renewal_brief'?input.cardCount:null,locale});
  }
  if(!Array.isArray(input.additionalSupportingSlides)||input.additionalSupportingSlides.length>24)fail('SUPPORTING_LAYOUT_REQUIRED','Keep all extra explanations explicit, or split this review.');
  for(const item of input.additionalSupportingSlides) {
    const slide=supportingTemplate(design,supportingSlides,item?.role);
    if(!slide||!allowedSupporting.has(item.role)||!Number.isInteger(item.phase)||item.phase<1||item.phase>4||typeof item.reason!=='string'||!item.reason.trim())fail('SUPPORTING_LAYOUT_REQUIRED','Choose a shared supporting layout, phase and reason.');
    preserveLibrary(slide,item.fields);
    validateFields(slide,item.fields,defaults[item.role],{layoutVariant:item.layoutVariant,locale});
  }
  if(input.workflow==='renewal_brief'&&(!Number.isInteger(input.cardCount)||input.cardCount<1||input.cardCount>3))fail('RENEWAL_CARD_COUNT','Choose one to three linked renewal cards.');
  if(!input.evidence?.length||input.evidence.some(e=>typeof e.text!=='string'||!e.text.trim())||!Array.isArray(input.gaps)||input.gaps.some(g=>typeof g!=='string'))fail('ISMA_EVIDENCE_REQUIRED','Keep source evidence and all gaps with the deck.');
  validateSlideVariants(input,design,locale);
  return {...loaded,proposal:clone(input),verified:true};
}
export function readPresenterPortrait(portraitPath,expectedSha256) {
  let bytes;
  try {
    if(typeof portraitPath!=='string'||!isAbsolute(portraitPath))throw Error('Expected a local portrait path');
    bytes=readFileSync(portraitPath);
  }catch{
    if(expectedSha256)fail('PRESENTER_PORTRAIT_CHANGED','The reviewed presenter photo is no longer available. Open a new private review.');
    fail('PRESENTER_PORTRAIT_UNAVAILABLE','The verified private presenter photo could not be read.');
  }
  const sha256=createHash('sha256').update(bytes).digest('hex');
  if(expectedSha256&&sha256!==expectedSha256)
    fail('PRESENTER_PORTRAIT_CHANGED','The presenter photo changed after this private review opened. Open a new private review.');
  if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')
    fail('PRESENTER_PORTRAIT_UNAVAILABLE','Use a verified private PNG for the presenter photo.');
  return {bytes,sha256};
}
export function prepareVerifiedLayoutHandoff(input,pageSize,scope,presenter={}) {
  return compileLayout(validateVerifiedLayoutDraft(input,scope),pageSize,presenter);
}
function compileLayout({kind,design,defaults,artwork,designDigest,supportingSlides,proposal,verified=false},pageSize,{presenterPortraitPath,presenterPortraitSha256}={}) {
  const portraitDigest=verified&&kind==='meeting'&&presenterPortraitPath
    ?readPresenterPortrait(presenterPortraitPath,presenterPortraitSha256).sha256:null;
  const locale=proposal.deckLocale===undefined?undefined:deckLocale(proposal.deckLocale);
  const meetingPeer=kind==='meeting'&&proposal.selectedRoles.includes('peer_comparison');
  const comparison=kind==='renewal'?proposal.renewalPeerComparison:meetingPeer?proposal.meetingPeerBenchmark:undefined;
  let benchmark;
  if(comparison!==undefined){
    if(!verified||comparison.evidence?.accountName!==proposal.accountName
      ||!proposal.evidence.some(item=>item.id==='account:'+comparison.evidence?.sourceDigest))
      fail('PEER_BENCHMARK_EVIDENCE_REQUIRED','Use peer evidence from the verified account in this presentation.');
    const {selection,...observations}=comparison;
    const {insight,...scopeSelection}=selection??{};
    const expected=projectPeerBenchmark(proposal.research?.core,{...scopeSelection,locale});
    if(insight!==undefined)expected.insight=insight;
    if(digest(expected)!==digest(observations))
      fail('PEER_BENCHMARK_EVIDENCE_CHANGED','Review the current evidence and peer scope for this comparison.');
    benchmark=buildPeerComparisonSlide(comparison,{role:meetingPeer?'peer_comparison':undefined,locale});
    validateFields(benchmark.slide,benchmark.fields,{}, {locale});
  }else if(kind==='renewal'){
    benchmark=buildPeerComparisonSlide(undefined,{locale});
    validateFields(benchmark.slide,benchmark.fields,{}, {locale});
  }
  const reviewInputs={
    ...(benchmark?{benchmarkLayoutDigest:digest(benchmark.slide)}:{}),
    ...(portraitDigest?{portraitDigest}:{}),
    ...(locale?{locale,templateWording:deckTemplateWording(locale)}:{}),
  };
  const contentDigest=Object.keys(reviewInputs).length?digest({proposal,...reviewInputs}):digest(proposal);
  if(Math.abs(pt(pageSize?.width)-design.sizePoints.width)>0.01||Math.abs(pt(pageSize?.height)-design.sizePoints.height)>0.01||!Number.isFinite(pt(pageSize?.width))||!Number.isFinite(pt(pageSize?.height))) fail('NATIVE_PAGE_SIZE_MISMATCH','Use the source aspect ratio and approved native page size before writing.');
  for(const [key,metric] of Object.entries(proposal.trendData||{})) {
    const issue=Native.trendIssue(metric,key);if(issue) fail(issue,'The complete '+key+' series needs valid measured positions, explicit gaps and comparison periods.');
    if(metric.values.length<2||metric.values.length>12||metric.values.filter(v=>v!==null).length<2) fail('INVALID_TREND_VALUE','Supply two to twelve periods with at least two measured values.');
  }
  const selected=new Set([...proposal.selectedRoles,...proposal.additionalSupportingSlides.map(x=>x.role)]);
  if(!verified&&(!proposal.trendData?.volume||!proposal.trendData?.frt||!proposal.trendData?.csat))fail('NATIVE_SERIES_COVERAGE','The selected full demo needs its complete invented chart dataset.');
  if(verified) {
    if(design.slides.some(s=>selected.has(s.role)&&(s.role==='baseline'||s.miniChart))&&(!proposal.trendData?.volume||proposal.trendData.volume.values.length<6))fail('NATIVE_SERIES_COVERAGE','The selected six-month chart needs its measured source periods. Omit it explicitly if unavailable.');
    if(selected.has('volume_trend')&&!proposal.trendData?.volume&&!proposal.trendData?.primary)fail('NATIVE_SERIES_COVERAGE','The demand chart needs measured source periods.');
    if(selected.has('volume_trend')&&(!proposal.trendData.volume?.priorYear||proposal.trendData.volume.periods.length!==12))fail('COMPLETE_VOLUME_COMPARISON_REQUIRED','Use a complete current and previous year comparison.');
    if(selected.has('speed_quality_trend')&&!(proposal.trendData?.frt||proposal.trendData?.csat))fail('NATIVE_SERIES_COVERAGE','The trend chart needs at least one measured response-speed or customer-satisfaction series.');
  }
  const trend=clone(proposal.trendData||{});
  for(const metric of ['frt','csat'])if(trend[metric]){
    trend[metric].periods=trend[metric].periods.map(period=>compactPeriod(period,locale));
    if(verified)delete trend[metric].insights;
  }
  const bandTrend=proposal.layoutVariants?.volume_trend==='T-BAND'
    ?ticketTrendBand(design.slides.find(slide=>slide.role==='volume_trend')):null;
  const seriesDesign=bandTrend?{...design,slides:design.slides.map(slide=>slide.role==='volume_trend'?bandTrend:slide)}:design;
  const updates=kind==='meeting'?buildNativeTrendUpdates(seriesBinding(seriesDesign,defaults),trend,{locale}):{};
  const sequence=[];
  const primary=slide=>({
    slide:slide.role==='peer_comparison'?meetingSamplePeerLayout(slide):slide,
    fields:proposal.fields[slide.role],layoutVariant:proposal.layoutVariants?.[slide.role],
  });
  for(const slide of design.slides.filter(s=>selected.has(s.role)&&proposal.selectedRoles.includes(s.role))){
    if(MAINTAINED_LAYOUT_PHASES[slide.role]||/^supporting_metric:/.test(slide.role))continue;
    sequence.push(benchmark?.slide.role===slide.role?benchmark:primary(slide));
    if(benchmark&&slide.role==='progress')sequence.push(benchmark);
    if(!/^phase_detail:phase_/.test(slide.role))continue;
    const phase=Number(slide.role.at(-1));
    const support=design.slides.filter(s=>proposal.selectedRoles.includes(s.role)&&
      (s.role==='supporting_metric:phase_'+phase||MAINTAINED_LAYOUT_PHASES[s.role]===phase))
      .map(primary);
    const extra=proposal.additionalSupportingSlides.filter(item=>item.phase===phase)
      .map(item=>({slide:supportingTemplate(design,supportingSlides,item.role),fields:item.fields,reason:item.reason,layoutVariant:item.layoutVariant}));
    const phaseSlides=[...support,...extra];
    sequence.push(...phaseSlides.filter(item=>!MAINTAINED_LAYOUT_PHASES[item.slide.role]),
      ...phaseSlides.filter(item=>MAINTAINED_LAYOUT_PHASES[item.slide.role]));
  }
  const requests=[],assets=[],expectedText=[],speakerNotes=[],slideIds=[],visibleFields=[],cornerRadii={};
  function textRequests(objectId,text,model,dynamic,dark=false,url=null) {
    if(dynamic)model=dynamicTextModel(model,{dark,url});
    text=text.replace(/\n+$/,'');if(!text)return;
    requests.push({insertText:{objectId,insertionIndex:0,text}});
    const style=clone(model.style),paragraph=clone(model.paragraphStyle);
    requests.push({updateTextStyle:{objectId,textRange:{type:'ALL'},style,fields:Object.keys(style).join(',')}});
    if(Object.keys(paragraph).length) requests.push({updateParagraphStyle:{objectId,textRange:{type:'ALL'},style:paragraph,fields:Object.keys(paragraph).join(',')}});
    if(dynamic) {
      let start=0;for(const [i,value] of text.split('\n').entries()) {
        const template=model.paragraphTemplates?.[Math.min(i,model.paragraphTemplates.length-1)];
        if(value.length && template && Object.keys(template.style).length) requests.push({updateTextStyle:{objectId,textRange:{type:'FIXED_RANGE',startIndex:start,endIndex:start+value.length},style:template.style,fields:Object.keys(template.style).join(',')}});
        start+=value.length+1;
      }
    } else for(const run of model.runs||[]) if(run.start<text.length) requests.push({updateTextStyle:{objectId,textRange:{type:'FIXED_RANGE',startIndex:run.start,endIndex:Math.min(run.end,text.length)},style:run.style,fields:[...Object.keys(run.style),...(run.clearLink?['link']:[])].join(',')}});
    if(url&&dark){
      // Apply the approved colour after setting the hyperlink. A provider may
      // assign its theme's hyperlink colour when the link is first created.
      requests.push({updateTextStyle:{objectId,textRange:{type:'ALL'},
        style:{foregroundColor:style.foregroundColor,underline:true},fields:'foregroundColor,underline'}});
    }
    expectedText.push({objectId,text});
  }
  sequence.forEach(({slide:baseSlide,fields,reason,layoutVariant},index)=>{
    const layout=layoutVariant==='T-BAND'?bandTrend:applyLayoutVariant(baseSlide,fields,layoutVariant);
    const slide=fitRenewalOpportunityCards(layout,fields,proposal.cardCount);
    const id='isma_native_'+kind+'_'+String(index+1).padStart(2,'0');slideIds.push(id);
    requests.push({createSlide:{objectId:id,slideLayoutReference:{predefinedLayout:'BLANK'}}});
    requests.push({updatePageProperties:{objectId:id,pageProperties:{pageBackgroundFill:slide.background},fields:'pageBackgroundFill'}});
    const hydrated=hydrate(slide,proposal,updates,locale);
    const nodes=slide.backgroundAsset?[{key:'background',kind:'asset',assetKey:slide.backgroundAsset,size:{width:{magnitude:720,unit:'PT'},height:{magnitude:405,unit:'PT'}},transform:{scaleX:1,scaleY:1,shearX:0,shearY:0,translateX:0,translateY:0,unit:'PT'}},...hydrated.nodes]:hydrated.nodes;
    for(const n of nodes) {
      const rawId=id+'_'+n.key,objectId=rawId.length<=45?rawId:id+'_'+createHash('sha256').update(n.key).digest('hex').slice(0,16),properties={pageObjectId:id,size:n.size,transform:n.transform};
      if(n.kind==='asset') {
        if(verified&&slide.role==='cover'&&DEMO_ONLY_PRESENTER_ARTWORK.includes(n.assetKey)){
          if(portraitDigest){
            assets.push({objectId,path:presenterPortraitPath,key:n.assetKey,sha256:portraitDigest,privatePresenter:true});
            requests.push({createImage:{objectId,url:presenterPortraitPath,elementProperties:properties}});
          }
          continue;
        }
        const path=fileURLToPath(new URL('../designs/'+kind+'-assets/'+n.assetKey+'.png',import.meta.url));
        const expected=artwork.assets.find(a=>a.key===n.assetKey);
        if(!expected || createHash('sha256').update(readFileSync(path)).digest('hex')!==expected.sha256) fail('DESIGN_ARTWORK_CHANGED','The approved artwork changed. Capture and review the design again.');
        assets.push({objectId,path,key:n.assetKey});requests.push({createImage:{objectId,url:path,elementProperties:properties}});continue;
      }
      if(n.kind==='line') {
        requests.push({createLine:{objectId,lineCategory:n.lineCategory,elementProperties:properties}});
        const style={...n.lineProperties};
        // Captured lines keep their geometry even when the source connection
        // target is absent from the bundled layout.
        for(const connection of ['startConnection','endConnection'])
          if(style[connection]&&!style[connection].connectedObjectId)delete style[connection];
        if(Object.keys(style).length)requests.push({updateLineProperties:{objectId,lineProperties:style,fields:Object.keys(style).join(',')}});
        continue;
      }
      const usesTemplate=!n.field&&!n.series&&n.displayText===undefined
        &&!Object.hasOwn(hydrated.overrides,n.key)&&!slide.maintainedSource;
      const templateText=usesTemplate?localizedTemplateText(n,locale):n.text;
      let text=hydrated.overrides[n.key]??n.displayText??(n.field?fields[n.field]:templateText?.plain);
      if(verified&&kind==='meeting'&&n.field==='cover_title')text+=' + Zendesk';
      if(n.field?.startsWith('period_label_')) text=compactPeriod(text,locale);
      if(!n.field && /^\d{1,2}\n?$/.test(text||'') && frame(n).topPt>375) text=String(index+1).padStart(2,'0');
      const hasText=!!text?.trim()&&!!n.text,separate=hasText&&n.shapeType!=='TEXT_BOX';
      const baseProperties=hasText&&!separate?{pageObjectId:id,...textFrame(n,slide.role)}:properties;
      requests.push({createShape:{objectId,shapeType:n.shapeType,elementProperties:baseProperties}});
      if(n.shapeType==='ROUND_RECTANGLE'&&(n.cornerStyle==='capsule'||n.cornerRadiusPt>0)){
        const {widthPt,heightPt}=frame(n),limit=Math.min(widthPt,heightPt)/2;
        cornerRadii[objectId]=n.cornerStyle==='capsule'?limit:Math.min(n.cornerRadiusPt,limit);
      }
      const shape=clone(n.shapeProperties);if(shape.shadow&&Object.keys(shape.shadow).length&&shape.shadow.propertyState!=='NOT_RENDERED')fail('NATIVE_DECORATION_CAPTURE_REQUIRED','Preserve the read-only source effect as neutral artwork before generating this slide.');delete shape.shadow;if(shape.autofit) shape.autofit={autofitType:'NONE'};
      if(shape.outline?.outlineFill?.solidFill?.alpha===0) shape.outline={propertyState:'NOT_RENDERED'};
      if(shape.shapeBackgroundFill?.solidFill?.alpha===0) shape.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
      if(Object.keys(shape).length) requests.push({updateShapeProperties:{objectId,shapeProperties:shape,fields:Object.keys(shape).map(k=>k==='autofit'?'autofit.autofitType':k).join(',')}});
      let textId=objectId;
      if(separate) {
        textId=objectId+'_text';requests.push({createShape:{objectId:textId,shapeType:'TEXT_BOX',elementProperties:{pageObjectId:id,...textFrame(n,slide.role)}}});
        requests.push({updateShapeProperties:{objectId:textId,shapeProperties:{shapeBackgroundFill:{propertyState:'NOT_RENDERED'},outline:{propertyState:'NOT_RENDERED'},contentAlignment:shape.contentAlignment||'TOP',autofit:{autofitType:'NONE'}},fields:'shapeBackgroundFill,outline,contentAlignment,autofit.autofitType'}});
      }
      if(hasText) {if(n.field&&!n.continuation)visibleFields.push({role:slide.role,field:n.field,additionalIndex:proposal.additionalSupportingSlides.findIndex(item=>item.fields===fields),text:n.displayText===undefined?text:fields[n.field]});const bg=slide.background?.solidFill?.color?.rgbColor;const dark=!!bg&&(bg.red||0)+(bg.green||0)+(bg.blue||0)<1.5;
        const resource=/^summary_phase_([1-4])_resource$/.exec(n.field||'');
        textRequests(textId,text,templateText,!!n.field||!!n.series||n.key===slide.sourceContextNoteKey,dark,resource?proposal.summaryResourceUrls?.[Number(resource[1])-1]:null);
        if(n.bulletPreset)requests.push({createParagraphBullets:{objectId:textId,textRange:{type:'ALL'},bulletPreset:n.bulletPreset}});}
    }
    speakerNotes.push({slideObjectId:id,text:[verified?'ISMA private draft — reviewed account evidence':'ISMA approved-layout experiment — invented content only',
      'Account: '+proposal.accountName,'Source version: '+proposal.sourceVersion,'Design version: '+proposal.designVersion,'Design digest: '+designDigest,
      'Source role: '+slide.role,'Source exemplar role: '+(slide.sourceRole||slide.role),'Source slide ordinal: '+slide.sourceSlideNumber,'Presentation quality contract: '+PRESENTATION_QUALITY_VERSION,...(layoutVariant?[(layoutVariant==='T-BAND'||layoutVariant==='S-CARDS'?'Slide layout: ':'Supporting layout: ')+layoutVariant]:[]),...(slide.maintainedSource?['Maintained source fingerprint: '+slide.maintainedSource.sourceFingerprint,'Maintained source modified: '+slide.maintainedSource.sourceModifiedAt]:[]),'Supporting rationale: '+(reason||(verified?'Reviewed account-specific content':'Reviewed invented example')),
      ...(benchmark?.slide.role===slide.role?['Peer benchmark evidence: '+JSON.stringify(comparison?.evidence??null),'Peer benchmark gaps: '+JSON.stringify(comparison?.gaps??[{code:'peer_comparison_unavailable'}])]:[]),
      'Content digest: '+contentDigest,'Evidence:',...proposal.evidence.map(e=>e.id+': '+(verified&&index>0?e.source+'; complete source notes on the opening slide':e.text)),...(verified?['Proposed recommendations:',...proposal.recommendations.map((r,i)=>'recommendation:'+(i+1)+': '+(index===0?JSON.stringify(r):'Complete wording and source references on the opening slide'))]:[]),'Source gaps:',...proposal.gaps,
      ...(slide.role==='baseline'&&proposal.research?.core?['Response-time comparisons to validate:',JSON.stringify(materialMetricChanges(proposal.research.core))]:[]),
      ...(['baseline','volume_trend','speed_quality_trend','maintained_explore'].includes(slide.role)?[verified?'Complete source chart data:':'Complete invented chart data:',JSON.stringify(proposal.trendData)]:[])].join('\n')+'\n'});
  });
  if(verified)for(const recommendation of proposal.recommendations){
    const actual=recommendation.slide_fields.map(target=>{
      const matches=visibleFields.filter(x=>x.role===target.role&&x.field===target.field&&x.additionalIndex===(target.additional_index??-1));
      if(matches.length!==1)fail('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','Each recommendation must remain on a visible selected native field, including the chosen renewal cards.');
      return matches[0].text;
    }).join(' ').replace(/\s+/g,' ').trim();
    if(actual!==recommendation.text.replace(/\s+/g,' ').trim())fail('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','The native rendering changed or omitted recommendation text.');
  }
  return {schemaVersion:'approved-native-layout-handoff-v1',synthetic:!verified,productionAuthorized:false,externalWrites:0,
    createPresentation:{title:'ISMA approved layouts — '+proposal.accountName+' — '+(kind==='meeting'?'meeting':'renewal')+(verified?' — private draft':' — invented')},
    requiredPageSizePoints:design.sizePoints,...(locale?{deckLocale:locale}:{}),contentDigest,designDigest,requests,assets,cornerRadii,expectedText,speakerNotes,slideIds,
    expected:{renderedFields:visibleFields,slideCount:sequence.length,editableTextShapes:expectedText.length,decorativeAssets:assets.length,roles:sequence.map(x=>x.slide.role),fieldTargets:sequence.map(x=>({role:x.slide.role,additionalIndex:proposal.additionalSupportingSlides.findIndex(item=>item.fields===x.fields),...(x.layoutVariant?{layoutVariant:x.layoutVariant}:{})}))}};
}
