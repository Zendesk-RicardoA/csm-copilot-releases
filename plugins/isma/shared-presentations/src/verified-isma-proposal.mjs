// Desktop source projection. No source reads, sample wording or external writes.
import {createHash} from 'node:crypto';
import {readApprovedDesign,APPROVED_DESIGN_VERSION} from './design-library.mjs';
import {digest} from './review.mjs';
import {PrototypeError} from './fixtures.mjs';
import Native from './native-contract-runtime.mjs';
import {deckLocale,deckLanguage,formatDeckNumber} from './deck-language.mjs';
import {OPTIONAL_LAYOUT_ROLES,MAINTAINED_LAYOUT_PHASES,maintainedDecisionIssue} from './layout-policy.mjs';
import {materialMetricChanges,PRESENTATION_QUALITY_VERSION} from './presentation-quality.mjs';
import {projectPeerBenchmark} from './peer-benchmark-projection.mjs';
import {performanceSlideReview,validatePerformanceSlideOmissions} from './performance-slide-review.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stop=(code,message)=>{throw new PrototypeError(code,message,422);};
const copy=structuredClone;
export function verifiedResearch(result) {
  const core=result?.account_brief,receipt=result?.account_intelligence_receipt;
  if(!['ready','partial','complete'].includes(result?.status)||core?.contract!=='AccountIntelligenceCoreV1'
    ||core.account?.identity_state!=='authoritative'||!core.account.display_name
    ||!receipt||!/^[a-f0-9]{64}$/.test(receipt.account_ref_digest||'')||receipt.content_digest!==hash(core))
    stop('SHARED_ACCOUNT_EVIDENCE_REQUIRED','Finish the same-account native brief before preparing a shared-layout deck.');
  const calls=core.sections.recent_conversations?.facts?.recent_calls||[];
  const interactions=calls.map(call=>({sourceRef:'interaction:'+hash(call),date:call.call_at||null,
    kind:'Recorded meeting notes',summary:call.title||'Meeting',details:copy(call),
    grounding:'Navigation notes; unverified commitments remain unverified.'}));
  const email=result.shared_email_context;
  let sourceDigest=receipt.content_digest,emailGaps=['Recent email content was not read for this account brief.'];
  if(email){
    const {digest:emailDigest,...payload}=email;
    if(email.account_ref_digest!==receipt.account_ref_digest||email.account_brief_digest!==receipt.content_digest
      ||!['checked','partial','unavailable','timed_out'].includes(email.state)||email.lookback_days!==180||email.message_limit!==25
      ||!Array.isArray(email.messages)||email.messages.length>25||!Array.isArray(email.gaps)||emailDigest!==hash(payload)
      ||email.messages.some(m=>!/^email:[a-f0-9]{64}$/.test(m.sourceRef||'')||m.kind!=='Email preview'||!m.details||typeof m.details.preview!=='string'))
      stop('SHARED_EMAIL_EVIDENCE_MISMATCH','Use only the current selected-account email-context receipt.');
    interactions.push(...copy(email.messages));
    sourceDigest=hash({account_brief_digest:receipt.content_digest,email_context_digest:emailDigest});
    emailGaps=[...email.gaps,'Email context covers up to 25 matching messages from the last 180 days. Previews do not establish the complete thread or commitments.'];
    if(email.state==='checked'&&!email.messages.length)emailGaps.push('The bounded Gmail search returned no matching messages for the verified account contacts.');
  }
  const callContext=result.shared_call_context;
  if(callContext){
    const {digest:contextDigest,...payload}=callContext;
    if(callContext.state!=='analyzed'||callContext.account_ref_digest!==receipt.account_ref_digest
      ||callContext.account_brief_digest!==receipt.content_digest||contextDigest!==hash(payload)
      ||!Array.isArray(callContext.findings)||!callContext.findings.length||callContext.findings_digest!==hash(callContext.findings))
      stop('SHARED_CALL_FINDINGS_CHANGED','Use the complete analyzed findings attached by the native same-account context control.');
    interactions.push(...callContext.findings.map((finding,index)=>({
      sourceRef:'callfinding:'+hash({contextDigest,index,finding}),date:callContext.call_at||null,kind:'Analyzed call finding',
      summary:finding.summary,details:copy(finding),grounding:'Paraphrased from the selected full call; source locator, confidence and proposed or agreed state are preserved.'
    })));
    sourceDigest=hash({account_and_email_digest:sourceDigest,call_context_digest:contextDigest});
  }
  return {core:copy(core),callContext:copy(callContext||null),display:copy(result.account_brief_display||null),details:copy(result.account_brief_details||null),receipt:copy(receipt),interactions,sourceDigest,emailGaps,
    accountId:receipt.account_ref_digest,accountName:core.account.display_name};
}
const period=p=>/^\d{6}$/.test(String(p))?String(p).slice(0,4)+'-'+String(p).slice(4):p;
export function measuredSharedTrends(core,locale) {
  const rows=core.sections.support_operations?.facts?.metric_table||[],trends={};
  for(const [key,name,unit] of [['volume','Tickets created','tickets'],['frt','Median first reply time','hours'],['csat','CSAT','percent']]) {
    const row=rows.find(r=>r.metric===name);
    if(!row?.trend?.length)continue;
    const latest=row.trend.slice(-12);
    const series={unit,periods:latest.map(r=>period(r.period)),values:latest.map(r=>r.value??null)};
    if(key==='volume') {
      series.metric='created';
      const months=new Map([...(row.prior_year_trend||[]),...row.trend].map(r=>[period(r.period),r.value]));
      const observed=value=>Number.isSafeInteger(value)&&value>=0;
      if(series.periods.length===12&&series.periods.every(value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value))){
        const periods=series.periods.map(value=>`${Number(value.slice(0,4))-1}${value.slice(4)}`);
        const values=periods.map(value=>months.get(value));
        if(values.every(observed)&&series.values.every(observed)){
          const priorYear={periods,values,metric:series.metric,unit};
          if(!Native.trendIssue({...series,priorYear},'volume')){
            series.priorYear=priorYear;
            const total=values=>formatDeckNumber(values.reduce((sum,value)=>sum+value,0),locale);
            const [current,previous]=locale&&deckLanguage(locale)==='es'
              ?['Últimos 12 meses','12 meses anteriores']:['Latest 12 months','Prior 12 months'];
            series.summaryValue=current+': '+total(series.values)+' · '+previous+': '+total(values);
          }
        }
      }
    }
    if(series.periods.length>=2&&series.periods.length<=12&&series.values.filter(v=>typeof v==='number'&&Number.isFinite(v)).length>=2)trends[key]=series;
  }
  return trends;
}
function presentationTrends(source,historicalComparison,locale){
  if(!historicalComparison)return measuredSharedTrends(source.core,locale);
  const core=copy(source.core);
  const row=core.sections.support_operations?.facts?.metric_table?.find(item=>item.metric==='Tickets created');
  const pairs=items=>items?.map(item=>[period(item.period),item.value]);
  if(!row||source.accountId!==historicalComparison.accountRef
    ||JSON.stringify(pairs(row.trend?.slice(-12)))!==JSON.stringify(pairs(historicalComparison.trend))
    ||historicalComparison.prior_year_trend?.at(-1)?.value!==row.year_ago_value)
    stop('VOLUME_COMPARISON_SOURCE_MISMATCH','Use the same account and match all twelve previously reviewed months and the year-ago anchor.');
  row.prior_year_trend=copy(historicalComparison.prior_year_trend);
  return measuredSharedTrends(core,locale);
}
const normalized=value=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const email=/(?:\bcorreo\b|\be-?mail\b|\bmailbox\b)/;
const triage=/(?:clasif|categoriz|asign|deriv|rout|sort|triag|assign)/;
const reporting=/(?:informe|report|dashboard|metric|analiti|analytics|totales)/;
const reportingCheck=/(?:compar|seman|diari|daily|weekly|descuadr|reconcil|baselin|valid|differs?|diferen|mismatch|\bmatch)/;
const walkthroughRole='workflow_walkthrough';

const walkthroughPatterns=[
  {
    recommendation:text=>email.test(text)&&triage.test(text),
    finding:text=>email.test(text)&&triage.test(text)&&/(?:manual|a mano|dificult|difficult|complic|sin categor|uncategor|sin asign|unassign|desorden|backlog)/.test(text),
    wording:{
      es:{
        title:'Clasificar un correo sobre un pedido',
        context:'Ejercicio con un correo de ejemplo. El cliente pregunta «¿Dónde está mi pedido?».',
        steps:[
          ['Lee la consulta','Identifica qué quiere saber el cliente.'],
          ['Clasifica el ticket','Registra «Seguimiento de envío» como motivo.'],
          ['Asigna el ticket','Elige el grupo de envíos y una persona responsable.'],
        ],
        outcome:'Comprueba que el ticket aparece en la vista de envíos con un responsable.',
      },
      en:{
        title:'Sort an email about an order',
        context:'Example email from a customer asking where their order is.',
        steps:[
          ['Read the request','Identify what the customer wants to know.'],
          ['Classify the ticket','Choose shipment tracking as the contact reason.'],
          ['Assign the ticket','Choose the shipping group and assign an owner.'],
        ],
        outcome:'Check that the ticket appears in the shipping view with an owner.',
      },
    },
  },
  {
    recommendation:(text,phaseContext)=>/\bexplore\b/.test(text+' '+phaseContext)
      &&reporting.test(text+' '+phaseContext)&&/(?:filtros?|filters?|muestr|sample|revis|review|compar|valid|reconcil)/.test(text),
    finding:text=>reporting.test(text)&&reportingCheck.test(text),
    wording:{
      es:{
        title:'Revisar el informe semanal en Explore',
        context:'Compara una semana de Explore con tu informe diario usando tickets de ejemplo.',
        steps:[
          ['Abre el panel','En Explore, abre el panel de Zendesk Support.'],
          ['Iguala los filtros','Usa las mismas fechas, métrica y filtros en ambos informes.'],
          ['Revisa la muestra','Abre de 10 a 20 tickets y revisa sus cambios de estado y asignación.'],
        ],
        outcome:'Anota qué diferencias puedes explicar y cuáles quedan por revisar.',
      },
      en:{
        title:'Review the weekly report in Explore',
        context:'Use example tickets to compare a week in Explore with the daily report.',
        steps:[
          ['Open the dashboard','Open the Zendesk Support dashboard in Explore.'],
          ['Match the filters','Use the same dates, metric and filters in both reports.'],
          ['Check a sample','Review status and assignment changes on 10 to 20 tickets.'],
        ],
        outcome:'Record which differences you can explain and which need another look.',
      },
    },
  },
];

function walkthroughCandidate(recommendation,proposal,findings){
  const phases=new Set(recommendation.slide_fields.map(target=>{
    const phase=/^phase_detail:phase_([1-4])$/.exec(target.role)?.[1];
    return phase&&proposal.selectedRoles.includes(target.role)?Number(phase):null;
  }).filter(Boolean));
  if(phases.size!==1)return null;
  const phase=[...phases][0];
  const phaseFields=proposal.fields['phase_detail:phase_'+phase];
  const phaseContext=normalized([phaseFields?.phase_title,phaseFields?.phase_objective].join(' '));
  const text=normalized(recommendation.text);
  const candidates=walkthroughPatterns.filter(pattern=>pattern.recommendation(text,phaseContext))
    .map(pattern=>({pattern,refs:recommendation.source_refs.filter(ref=>{
      const finding=findings.get(ref);
      return finding&&pattern.finding(normalized(finding.summary));
    })})).filter(candidate=>candidate.refs.length);
  return candidates.length===1?{...candidates[0],phase}:null;
}

// Compose before review. Only same-account analyzed call findings cited by a
// recommendation in a selected phase can trigger a supported procedure.
export function addEvidenceWalkthroughs(proposal) {
  if(proposal.workflow!=='meeting_prep'||!proposal.research.callContext)return proposal;
  const evidenceRefs=new Set(proposal.evidence.map(item=>item.id));
  const accountRef='account:'+proposal.research.callContext.account_brief_digest;
  if(!evidenceRefs.has(accountRef))return proposal;
  const findings=new Map(proposal.research.interactions.filter(item=>item.kind==='Analyzed call finding'
    &&evidenceRefs.has(item.sourceRef)&&['high','medium'].includes(item.details?.confidence)
    &&typeof item.details.locator==='string'&&item.details.locator.trim()).map(item=>[item.sourceRef,item.details]));
  const slides=[...proposal.additionalSupportingSlides],recommendations=[...proposal.recommendations];
  const occupiedPhases=new Set(slides.filter(slide=>slide.role===walkthroughRole).map(slide=>slide.phase));
  const usedPatterns=new Set();
  for(const recommendation of proposal.recommendations) {
    const candidate=walkthroughCandidate(recommendation,proposal,findings);
    if(!candidate||occupiedPhases.has(candidate.phase)||usedPatterns.has(candidate.pattern))continue;
    const {pattern,phase,refs}=candidate;
    const es=proposal.deckLocale?deckLanguage(proposal.deckLocale)==='es'
      :/(?:[ñáéíóú]|\b(?:los|las|una|para|del|correo|informe|equipo)\b)/i.test(recommendation.text);
    const {title,context,steps,outcome}=pattern.wording[es?'es':'en'];
    const fields={walkthrough_title:title,walkthrough_context:context};
    const slide_fields=steps.map(([heading,body],index)=>{
      fields['walkthrough_step_'+(index+1)+'_title']=heading;
      const field='walkthrough_step_'+(index+1)+'_body';
      fields[field]=body;
      return {role:walkthroughRole,field,additional_index:slides.length};
    });
    fields.walkthrough_outcome=outcome;
    recommendations.push({status:'proposed',text:slide_fields.map(target=>fields[target.field]).join(' '),
      source_refs:[...new Set([accountRef,...refs])],slide_fields});
    slides.push({role:walkthroughRole,phase,
      reason:es?'Practicar la acción de esta fase con un ejemplo.':'Practice the evidence-backed action in this phase with a sample.',fields});
    occupiedPhases.add(phase);
    usedPatterns.add(pattern);
  }
  if(recommendations.length>50)stop('RECOMMENDATIONS_REVIEW_REQUIRED','Keep the complete recommendations and walkthroughs in scope, or split this review.');
  return {...proposal,recommendations,additionalSupportingSlides:slides};
}

export function sharedLayoutRequirements(result,workflow='meeting_prep',{historicalComparison,locale}={}) {
  const source=verifiedResearch(result),{design,designDigest,supportingSlides}=readApprovedDesign(workflow);
  const trends=presentationTrends(source,historicalComparison,locale);
  return {workflow,account_name:source.accountName,account_ref:source.accountId,source_digest:source.sourceDigest,design_digest:designDigest,
    deck_languages:['en','es'],...(locale!==undefined?{deck_locale:deckLocale(locale)}:{}),
    language_instruction:'Choose one deck_locale for the whole draft (English or Spanish). Compose account fields, recommendations, metric text and supporting copy in that language, retaining source facts and links. Shared design labels and measured chart labels follow the same locale.',
    fields:design.slides.map(s=>({role:s.role,optional:OPTIONAL_LAYOUT_ROLES.includes(s.role),fields:[...new Set(s.nodes.filter(n=>n.field&&n.text&&!/_series$/.test(n.field)).map(n=>n.field))],field_limits:Object.fromEntries(s.nodes.filter(n=>n.field&&n.text&&!/_series$/.test(n.field)).map(n=>[n.field,{max_characters:Native.maxCharacters(s.role.split(':')[0],n.field)||null}]))})),
    supporting_layouts:supportingSlides.map(slide=>({role:slide.role,
      fields:slide.nodes.filter(node=>node.field&&node.text).map(node=>node.field),
      placement:'After the relevant phase and before its maintained slides.',
      instruction:'A phase recommendation linked to relevant analyzed call findings can generate a three-step walkthrough for email ticket triage or comparing reports in Explore. Review the generated wording with the rest of the proposal. An explicit walkthrough in the same phase takes precedence.'})),
    maintained_slide_options:Object.entries(MAINTAINED_LAYOUT_PHASES).map(([role,phase])=>({role,default_phase:phase,
      instruction:'Keep the maintained library wording and design. Include when this phase needs the explanation; otherwise give an evidence-linked omission reason. Do not claim commercial entitlement from interest or usage flags.'})),
    library_decision_fields:['role','phase','include','reason','source_refs'],
    measured_trends:trends,account_research:source.core,recent_interactions:source.interactions,
    ...(workflow==='meeting_prep'?{
      performance_slide_review:performanceSlideReview(source.core,trends,locale),
      performance_slide_instruction:'Include available evidence layouts when relevant. For each available slide you leave out, enter its relevance reason in performance_slide_omissions.',
    }:{}),
    conversation_context:source.callContext||{state:'preparation_only',call_notes:source.interactions.filter(item=>item.kind==='Recorded meeting notes').length,
      email_previews:source.interactions.filter(item=>item.kind==='Email preview').length,
      note:'This snapshot has no analyzed selected-call findings. Do not turn telemetry or scheduling previews into stated customer goals. Attach existing native findings with beta_bind_shared_presentation_call_context for call-specific planning.'},
    source_gaps:[...(source.core.source_gaps||[]),...source.emailGaps],source_reads:0,external_writes:0,
    presentation_quality:{version:PRESENTATION_QUALITY_VERSION,default_profile:'presenter-v1',minimum_narrative_pt:12,
      account_label:'Use a verified account name or an explicit user-selected display label. Keep legal identity in private source notes.',
      structure:'Put the approved Agenda directly after the cover, before the alignment slide. Keep the overview, four phases and closing roadmap summary. In each phase, follow the proposed actions with supporting data, practical Zendesk guidance and the relevant maintained slides. End with the summary, resources and approved close.',
      content:'Lead with the customer’s goal and three distinct, supported pain points. Keep the exemplar headings. Explain what each metric pattern means for the customer’s work without repeating the numbers or inferring causes. Keep measurement validation in the private notes when it is not part of the customer decision.',
      volume_comparison:'Use the volume slide only with a complete measured 24-month comparison. Supply volume_insights as one to four distinct implications for the customer, linked to the measured pattern and the work it informs.',
      summary_resources:'Recap each phase with its customer action, one concrete outcome that explains the work, and one linked resource. Use suggested week ranges from kickoff, or agreed dates when available. Omit repeated status prefixes and keep any dependency that controls the timing. Use summary_resource_urls for four optional public HTTPS links, one per phase.',
      material_metric_changes:materialMetricChanges(source.core),
      metric_review_fields:['metric','status','slide_fields'],metric_review_status:'needs_validation'},
    presenter_policy:'Use the signed-in operator’s verified name and role or their explicit input. Real drafts use text-only presenter details unless a separately verified personal image is supplied; the example portrait is never substituted.',
    instruction:'Compose complete account-specific wording from this evidence. Mark recommendations as proposed. Do not claim commitments from call-note navigation. Use null for explicitly omitted layouts. For each recommendation, include slide_fields [{role,field,additional_index?}]. Their text, joined in order, must equal its complete text. Keep all explanations, evidence references and source gaps.'};
}
export function buildVerifiedIsmaProposal(result,input,{historicalComparison}={}) {
  const source=verifiedResearch(result),workflow=input.workflow||'meeting_prep',{design,defaults,designDigest}=readApprovedDesign(workflow);
  if(input.account_ref!==source.accountId||input.source_digest!==source.sourceDigest)
    stop('SHARED_SOURCE_CHANGED','Use the current account and source digest returned by the layout requirements.');
  const fields=copy(input.fields),roles=design.slides.map(s=>s.role);
  const accountDisplayLabel=input.account_display_label??source.accountName;
  if(typeof accountDisplayLabel!=='string'||!accountDisplayLabel.trim()||accountDisplayLabel.length>120||/[\u0000-\u001f]/.test(accountDisplayLabel))
    stop('ACCOUNT_DISPLAY_LABEL_REQUIRED','Use the verified account name or a short label explicitly selected for this presentation.');
  if(!fields||Object.keys(fields).some(r=>!roles.includes(r)))stop('DESIGN_FIELD_COVERAGE','Keep every selected role and no unrecognized fields.');
  for(const role of roles)if(!Object.hasOwn(fields,role))fields[role]=null;
  const locale=input.deck_locale===undefined?undefined:deckLocale(input.deck_locale);
  const trendData=presentationTrends(source,historicalComparison,locale);
  if(workflow==='meeting_prep'&&input.selected_roles?.includes('volume_trend')){
    if(!trendData.volume?.priorYear)stop('COMPLETE_VOLUME_COMPARISON_REQUIRED','Use the full 24 measured months for the year-over-year volume chart.');
    if(!Array.isArray(input.volume_insights)||input.volume_insights.length<1||input.volume_insights.length>4
      ||input.volume_insights.some(line=>Native.customerImplicationIssue(line)||line.length>108)
      ||new Set(input.volume_insights.map(line=>line.trim())).size!==input.volume_insights.length)
      stop('CUSTOMER_IMPLICATION_REVIEW_REQUIRED','Include distinct, reviewed implications for what the volume trend means for the customer.');
    trendData.volume.insights=copy(input.volume_insights);
  }
  validatePerformanceSlideOmissions(input.performance_slide_omissions);
  if(workflow==='meeting_prep'&&input.selected_roles?.includes('speed_quality_trend')&&input.speed_insights!==undefined){
    const lines=input.speed_insights;
    if(!Array.isArray(lines)||lines.length<1||lines.length>3
      ||lines.some(line=>typeof line!=='string'||Native.customerImplicationIssue(line)||line.length>108)
      ||new Set(lines.map(line=>line.trim())).size!==lines.length)
      stop('CUSTOMER_IMPLICATION_REVIEW_REQUIRED','Use up to three distinct, supported takeaways for the response-speed and quality trend.');
    if(trendData.frt||trendData.csat)(trendData.frt||trendData.csat).insights=copy(lines);
  }
  const summaryResourceUrls=copy(input.summary_resource_urls||[]);
  if(!Array.isArray(summaryResourceUrls)||summaryResourceUrls.length>4||summaryResourceUrls.some(url=>url!==null&&
    (typeof url!=='string'||url.length>350||!/^https:\/\/(?:support|developer)\.zendesk\.com\/[\w\-./]+$/.test(url))))
    stop('SUMMARY_RESOURCE_LINK_INVALID','Use public Zendesk Help Center or developer documentation links in phase order.');
  if(workflow==='renewal_brief')for(const slide of design.slides)if(fields[slide.role])for(const node of slide.nodes){
    const card=/^card_(\d+)\./.exec(node.field||'');
    if(card&&Number(card[1])>(input.card_count??3)&&!Object.hasOwn(fields[slide.role],node.field))fields[slide.role][node.field]=null;
  }
  const allowedRefs=new Set(['account:'+source.sourceDigest,'account:'+source.receipt.content_digest,...source.interactions.map(i=>i.sourceRef)]);
  const recommendations=input.recommendations;
  if(!Array.isArray(recommendations)||!recommendations.length||recommendations.length>50)
    stop('RECOMMENDATIONS_REVIEW_REQUIRED','Include the complete proposed recommendations and their evidence before review.');
  for(const item of recommendations) {
    if(typeof item.text!=='string'||!item.text.trim()||item.status!=='proposed'||!item.source_refs?.length||item.source_refs.some(r=>!allowedRefs.has(r)))
      stop('RECOMMENDATION_GROUNDING_REQUIRED','Keep each recommendation proposed and link it to this account evidence or a returned interaction.');
    if(!Array.isArray(item.slide_fields)||!item.slide_fields.length)stop('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','Map every complete recommendation to its visible reviewed slide fields.');
    const visible=item.slide_fields.map(target=>{
      let values;
      if(Number.isInteger(target.additional_index)) {
        const extra=input.additional_supporting_slides?.[target.additional_index];
        if(!extra||extra.role!==target.role)stop('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','Use the exact selected supporting slide for this recommendation.');
        values=extra.fields;
      }else{
        if(!input.selected_roles?.includes(target.role))stop('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','A recommendation cannot be mapped only to an omitted slide.');
        values=fields[target.role];
      }
      if(typeof values?.[target.field]!=='string')stop('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','Map this complete recommendation to an actual visible text field.');
      return values[target.field];
    }).join(' ').replace(/\s+/g,' ').trim();
    if(visible!==item.text.replace(/\s+/g,' ').trim())stop('RECOMMENDATION_SLIDE_COVERAGE_REQUIRED','The complete recommendation wording must be preserved in its mapped visible fields.');

  }
  if(workflow==='meeting_prep')for(const role of Object.keys(MAINTAINED_LAYOUT_PHASES)){
    if(input.selected_roles?.includes(role)&&fields[role]===null)fields[role]=copy(defaults[role]);
  }
  if(source.callContext&&workflow==='meeting_prep'&&!recommendations.some(item=>item.source_refs.some(ref=>ref.startsWith('callfinding:'))))
    stop('CALL_FINDINGS_NOT_USED','Link the proposed plan to the relevant analyzed call findings; do not ignore the selected conversation context.');
  const metricReviews=copy(input.metric_reviews||[]);
  for(const metric of workflow==='meeting_prep'?materialMetricChanges(source.core):[]){
    const review=metricReviews.find(item=>item.metric===metric.metric);
    if(!review||review.status!=='needs_validation'||!Array.isArray(review.slide_fields)
      ||review.slide_fields.some(target=>!input.selected_roles?.includes(target.role)||typeof fields[target.role]?.[target.field]!=='string'))
      stop('MATERIAL_METRIC_REVIEW_REQUIRED','Explain or explicitly validate the measured change in '+metric.metric+' on a selected slide.');
    if(!review.slide_fields.length)continue;
    const wording=review.slide_fields.map(target=>fields[target.role][target.field]).join(' ');
    const includesValue=value=>[String(value),formatDeckNumber(value,locale,{maximumFractionDigits:12})].some(form=>{
      const escaped=form.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      return new RegExp('(^|[^0-9.])'+escaped+'([^0-9.]|$)').test(wording);
    });
    if(!includesValue(metric.current)||!includesValue(metric.yearAgo))
      stop('MATERIAL_METRIC_REVIEW_REQUIRED','Keep both measured comparison values visible when reviewing '+metric.metric+'.');
  }
  const evidence=[{id:'account:'+source.receipt.content_digest,source:'Current account brief',state:source.core.brief_state,
    text:'Source-linked account evidence: '+source.accountName+'; source digest '+source.receipt.content_digest+'.'},
    ...(source.sourceDigest===source.receipt.content_digest?[]:[{id:'account:'+source.sourceDigest,source:'Current combined presentation evidence',state:source.core.brief_state,
      text:'This exact account and interaction snapshot: '+source.sourceDigest+'.'}]),
    ...source.interactions.map(i=>({id:i.sourceRef,source:i.kind,state:'source_notes',text:(i.date||'Date not established')+': '+JSON.stringify(i.details)})),
    ...(historicalComparison?[{id:'comparison:'+hash(trendData.volume),source:'Same-account RBA monthly support metrics',state:'verified',
      text:'Additional historical months verified against all twelve original months and the year-ago anchor.'}]:[])];
  const gaps=[...new Set([...(source.core.source_gaps||[]),...(source.callContext?[]:['Recent call notes do not confirm goals or commitments unless separately reviewed.']),...source.emailGaps])];
  let peerBenchmark;
  const meetingPeer=workflow==='meeting_prep'&&(input.selected_roles?.includes('peer_comparison')||input.peer_benchmark!==undefined);
  const renewalPeer=workflow==='renewal_brief';
  if((input.peer_benchmark!==undefined&&!meetingPeer)||(input.renewal_peer_benchmark!==undefined&&!renewalPeer))
    stop('PEER_SELECTION_INVALID','Choose a peer benchmark only for a selected comparison slide.');
  if(meetingPeer||renewalPeer){
    const selection=meetingPeer?(input.peer_benchmark??{}):(input.renewal_peer_benchmark===undefined?{}:input.renewal_peer_benchmark);
    if(!selection||Array.isArray(selection)||typeof selection!=='object'||Object.keys(selection).some(key=>!['scopeRef','metrics','quartile','insight'].includes(key)))
      stop('PEER_SELECTION_INVALID','Choose a peer benchmark scope and metrics.');
    const {insight,...scopeSelection}=selection;
    if(insight!==undefined&&Native.customerImplicationIssue(insight))
      stop('CUSTOMER_IMPLICATION_REVIEW_REQUIRED','Use the reviewed customer takeaway for the verified peer comparison.');
    peerBenchmark={...projectPeerBenchmark(source.core,{...scopeSelection,locale}),
      ...(insight===undefined?{}:{insight}),selection:copy(selection)};
    if(!peerBenchmark.rows.length){
      if(meetingPeer||input.renewal_peer_benchmark!==undefined)
        stop('PEER_BENCHMARK_EVIDENCE_REQUIRED','Review an available comparable peer scope before including the slide.');
      gaps.push('A comparable peer benchmark was unavailable for this renewal brief.');
      peerBenchmark=undefined;
    }
  }
  const proposal={schemaVersion:'isma-native-research-projection-v1',synthetic:false,productionAuthorized:false,
    ...(meetingPeer?{meetingPeerBenchmark:peerBenchmark}:renewalPeer&&peerBenchmark?{renewalPeerComparison:peerBenchmark}:{}),
    accountId:source.accountId,accountName:source.accountName,accountDisplayLabel,workflow,sourceVersion:source.sourceDigest,
    presentationProfile:input.presentation_profile||'presenter-v1',metricReviews,...(locale?{deckLocale:locale}:{}),
    designVersion:APPROVED_DESIGN_VERSION,designDigest,fields,selectedRoles:copy(input.selected_roles),
    additionalSupportingSlides:copy(input.additional_supporting_slides||[]),cardCount:input.card_count??3,
    trendData,summaryResourceUrls,...(input.performance_slide_omissions?{performanceSlideOmissions:copy(input.performance_slide_omissions)}:{}),research:{core:source.core,display:source.display,details:source.details,interactions:source.interactions,callContext:source.callContext},
    recommendations:copy(recommendations),evidence,gaps,librarySlideDecisions:copy(input.library_slide_decisions||[])};
  const issue=maintainedDecisionIssue(proposal);
  if(issue)stop('MAINTAINED_SLIDE_DECISION_REQUIRED',issue);
  return addEvidenceWalkthroughs(proposal);
}
