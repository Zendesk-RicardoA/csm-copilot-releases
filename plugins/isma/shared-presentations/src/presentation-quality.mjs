// Stable presentation rules shared by preview and export. No source reads or writes.
import {PrototypeError} from './fixtures.mjs';
import {brandTokens} from './brand-palette.mjs';

export const PRESENTATION_QUALITY_VERSION='approved-roadmap-v3';

const clone=structuredClone;
const box=n=>({x:n.transform.translateX,y:n.transform.translateY,
  w:n.size.width.magnitude*n.transform.scaleX,h:n.size.height.magnitude*n.transform.scaleY});
function place(n,x,y,w,h){
  if(!n)return;
  n.size={width:{magnitude:w,unit:'PT'},height:{magnitude:h,unit:'PT'}};
  n.transform={scaleX:1,scaleY:1,shearX:0,shearY:0,translateX:x,translateY:y,unit:'PT'};
}
function type(n,size){
  if(!n?.text)return;
  const set=s=>{s.fontFamily='Inter';s.fontSize={magnitude:size,unit:'PT'};
    if(s.weightedFontFamily)s.weightedFontFamily.fontFamily='Inter';};
  set(n.text.style);for(const r of n.text.runs||[])set(r.style);
  for(const p of n.text.paragraphTemplates||[])set(p.style);
}
export const isReferenceSlide=slide=>!!slide.maintainedSource||slide.role==='resource_library';

/** A versioned layout family, independent of customer wording and conversation turns.
 * Reuse captured objects and place maintained originals beside their phase.
 */
export function applyPresentationQuality(capture){
  const design=clone(capture);
  if(!design.slides.some(s=>s.role==='what_was_heard'))return design;
  design.qualityVersion=PRESENTATION_QUALITY_VERSION;
  for(const slide of design.slides){
    if(slide.role==='resource_library'){
      const community=slide.nodes.find(n=>n.text?.plain.startsWith('HELP CENTER AND COMMUNITY'));
      if(community){
        const b=box(community);
        // Keep the linked heading on one line inside its original card.
        place(community,b.x,b.y,167,b.h);
      }
    }
    if(isReferenceSlide(slide))continue;
    const field=(name,x,y,w,h,size)=>{const n=slide.nodes.find(n=>n.field===name);if(!n)return;
      if(x!==null)place(n,x,y,w,h);if(size)type(n,size);return n;};
    for(const n of slide.nodes.filter(n=>n.text)){
      if(n.field)n.text.insets={left:0,right:0,top:0,bottom:0};
      if(n.field&&n.field!=='scale_note'&&/_note$/.test(n.field)){const b=box(n);place(n,b.x,378,637,22);type(n,9);}
      if(n.field&&!n.series&&!/^(?:baseline_(?:value|period)_\d|period_label_\d|scale_note|.*(?:_note|_context)|presentation_period|phase_number)$/.test(n.field)){
        type(n,Math.max(12,n.text.style.fontSize?.magnitude||12));
      }
    }
    for(const n of slide.nodes.filter(n=>!n.text&&n.kind==='shape')){
      const b=box(n);if(b.x>=30&&b.x<=60&&b.y>=68&&b.y<=88&&b.w>=25&&b.w<=80&&b.h>0&&b.h<=6)n.transform.translateY=90;
    }
    if(slide.role==='cover'){
      field('cover_title',45,82,385,118,40);
      const subtitle=clone(slide.nodes.find(n=>n.field==='cover_title'));
      subtitle.key='quality_cover_subtitle';subtitle.field='cover_subtitle';subtitle.text.plain='Support priorities and next steps';
      subtitle.text.runs=[];subtitle.text.paragraphTemplates=[];place(subtitle,45,218,370,65);type(subtitle,20);slide.nodes.push(subtitle);
      field('presenter',107,319,220,50,15);
    }
    if(slide.role==='agenda'){
      const agenda=slide.nodes.find(n=>n.key==='s02_slide_1');
      if(agenda){
        const b=box(agenda);
        place(agenda,b.x,b.y,b.w,270);
      }
    }
    if(slide.role==='what_was_heard')for(let i=1;i<=3;i++){
      field('pain_'+i+'_title',434,73+(i-1)*104,255,25,14);
      field('pain_'+i+'_body',434,104+(i-1)*104,240,55,12);
    }
    if(slide.role==='baseline'){
      field('baseline_subtitle',42,55,430,22,12);
      field('baseline_plan_summary',525,43,170,34,11);
      for(let i=1;i<=4;i++){
        const label=slide.nodes.find(n=>n.field==='baseline_metric_'+i+'_label');
        if(!label)continue;
        const {x,w}=box(label);
        field('baseline_metric_'+i+'_label',x,109,w,16,11);
        field('baseline_metric_'+i+'_value',x,126,w,24,18);
        field('baseline_metric_'+i+'_context',x,148,w,22,9);
      }
      // Lower the plot as a unit so its zero baseline aligns with the
      // analysis panel bottom and the heading clears the highest value.
      for(const n of slide.nodes){
        if(/^baseline_(?:bar|period)_\d$/.test(n.field||''))n.transform.translateY+=21.15;
        if(/^baseline_(value|period)_\d$/.test(n.field||'')){type(n,10);n.text.insets={left:0,right:0,top:0,bottom:0};n.size.height.magnitude=Math.max(n.size.height.magnitude,15);}
      }
      field('baseline_chart_title',42,184,270,20,12);
      field('baseline_insight_title',342,194,315,35,15);
      field('baseline_insight_body',342,246,315,72,12);
    }
    if(slide.role==='volume_trend'){
      field('volume_trend_subtitle',32,59,656,25,12);
      field('current_series_label',38,115,150,18,10);
      field('prior_series_label',159,115,220,18,10);
      field('scale_note',38,320,375,15,9);
      const panel=slide.nodes.find(n=>n.key==='s05_slide_46');
      if(panel){
        const b=box(panel);
        place(panel,b.x,b.y,b.w,b.h+10);
      }
      for(const n of slide.nodes.filter(n=>n.series?.field==='volume_trend_series')){
        const key=n.series.target;
        if(/^insight_[1-5]$/.test(key)){
          const i=Number(key.at(-1))-1;
          place(n,477,150+i*38,191,36);type(n,12);
          n.shapeProperties.contentAlignment='TOP';
          n.shapeProperties.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
          n.shapeProperties.outline={propertyState:'NOT_RENDERED'};
          n.text.insets={left:0,right:0,top:0,bottom:0};
        }else if(/^value_/.test(key)){
          const b=box(n);
          place(n,b.x,b.y,b.w,14);type(n,10);
          n.text.insets={left:0,right:0,top:0,bottom:0};
        }else if(key==='summary_value'||key==='summary_change'){
          const primary=key==='summary_value';
          place(n,42,primary?339:358,410,primary?18:14);
          type(n,primary?12:9);
          n.text.insets={left:0,right:0,top:0,bottom:0};
          n.text.paragraphStyle.alignment='START';
          n.shapeProperties.contentAlignment='TOP';
        }
      }
      for(const n of slide.nodes.filter(n=>/^period_label_/.test(n.field||''))){type(n,10);n.text.insets={left:0,right:0,top:0,bottom:0};n.size.height.magnitude=Math.max(n.size.height.magnitude,28);}
    }
    if(slide.role==='speed_quality_trend'){
      for(const node of slide.nodes.filter(n=>n.series?.target==='end_value')){
        const b=box(node);
        // Keep the text aligned to the last plotted point and fit a full
        // month and percentage on one line.
        place(node,b.x+b.w-68,b.y,68,16);
        node.text.insets={left:0,right:0,top:0,bottom:0};
      }
    }
    if(/^supporting_metric:phase_/.test(slide.role)){
      for(const node of slide.nodes.filter(n=>['Insight','How we will measure'].includes(n.text?.plain.trim()))){
        const b=box(node);
        place(node,b.x,b.y,b.w,b.h+4);
      }
    }
    if(slide.role==='plan_overview')for(let i=1;i<=4;i++){
      const action=slide.nodes.find(n=>n.field==='phase_'+i+'_action');
      if(action){
        const b=box(action);
        place(action,b.x,175,b.w,54);
        action.shapeProperties.contentAlignment='TOP';
      }
      const outcome=slide.nodes.find(n=>n.field==='phase_'+i+'_outcome');
      if(outcome){
        const b=box(outcome);
        place(outcome,b.x,233,b.w,43);
      }
    }
    if(slide.role.startsWith('phase_detail:')){
      // Fixed captions retain their native insets. Put the dynamic copy back
      // on that same horizontal start, with space to wrap onto several lines.
      for(const n of slide.nodes.filter(n=>['phase_focus','phase_success','phase_next_step'].includes(n.field))){
        const b=box(n),start=7.19882;
        place(n,b.x+start,b.y,b.w-start,b.h);
      }
    }
    if(slide.role==='peer_comparison'){
      field('peer_subtitle',40,65,637,27,12);
      for(let i=1;i<=3;i++){
        const y=143+(i-1)*68;
        field('peer_metric_'+i,40,y,118,32,12);
        for(const [key,x,w]of [['current',165,80],['average',250,80],['top_performer',335,95]])field('peer_'+key+'_'+i,x,y,w,30,12);
        field('peer_delta_'+i,40,y+33,145,32,10);
      }
      for(let i=1;i<=5;i++)field('peer_insight_'+i,483,139+(i-1)*44,190,44,12);
    }
    if(slide.role==='investigation_focus')field('investigation_decision_note',58,352,580,35,12);
    if(slide.role==='measurement_plan'){
      field('measurement_subtitle',42,61,637,28,12);
      const columns=[['metric',52,122],['baseline',188,148],['target',350,180],['cadence',546,116]];
      for(const [key,x,w]of columns){
        field('measurement_header_'+key,x,100,w,25,12);
        for(let i=1;i<=3;i++)field('measurement_'+key+'_'+i,x,137+(i-1)*74,w,65,12);
      }
      for(const n of slide.nodes.filter(n=>!n.text&&n.kind==='shape')){
        const b=box(n);if(b.w>600&&b.y>110&&b.y<190){const i=Math.round((b.y-115)/28);place(n,b.x,130+i*74,b.w,69);}
      }
    }
    if(slide.role==='next_steps'){
      field('next_actions_subtitle',42,55,637,24,12);
      for(let i=1;i<=4;i++){
        const y=105+(i-1)*43;
        field('next_action_'+i+'_owner',48,y+7,110,26,12);
        field('next_action_'+i,181,y,488,40,13);
      }
      for(const n of slide.nodes.filter(n=>!n.text&&n.kind==='shape')){
        const b=box(n);if(b.x>39&&b.x<50&&b.w<100&&b.y>90&&b.y<210){const i=Math.round((b.y-95)/35.6);place(n,42,112+i*43,122,26);}
      }
    }
    if(slide.role==='closing_summary'){
      for(let i=1;i<=4;i++){
        const top=92+(i-1)*62;
        const counter=field('summary_phase_'+i+'_number',28,top-1,24,24,12);
        if(counter){
          counter.shapeProperties.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
          counter.shapeProperties.outline={propertyState:'NOT_RENDERED'};
        }
        field('summary_phase_'+i+'_title',70,top,330,22,14);
        field('summary_phase_'+i+'_outcome',70,top+24,330,20,12);
        field('summary_phase_'+i+'_resource',70,top+44,330,19,12);
        field('summary_phase_'+i+'_timeframe',525,top,160,35,12);
      }
      field('shared_direction_label',28,374,122,22,12);
      field('shared_direction',156,374,517,22,12);
    }
  }
  return design;
}

// The sample comparison uses editable fields on the captured layout.
// Leave the static source exemplars available to the evidence-driven
// benchmark builder, which uses its own row placement.
export function meetingSamplePeerLayout(slide) {
  const nodes=clone(slide.nodes).filter(node=>!/^s07_slide_3[1-4]$/.test(node.key));
  const byKey=number=>nodes.find(node=>node.key==='s07_slide_'+number);
  const byField=field=>nodes.find(node=>node.field===field);
  for(const [index,[name,x,width]] of [
    ['metric',50,110],['current',165,80],['average',250,80],['top_performer',335,95],
  ].entries()){
    place(byField('peer_header_'+name),x,101,width,22);
    for(let i=1;i<=3;i++){
      const top=133+(i-1)*68;
      if(index===0){
        place(byKey(9+(i-1)*6),40,top,405,58);
        place(byField('peer_metric_'+i),x,top+5,width,21);
        place(byField('peer_delta_'+i),x,top+30,145,22);
      }else place(byField('peer_'+name+'_'+i),x,top+11,width,32);
    }
  }
  place(byKey(27),470,100,205,262);
  place(byKey(29),498,117,145,20);
  for(let i=1;i<=5;i++){
    const insight=byField('peer_insight_'+i);
    place(insight,487,150+(i-1)*39,171,34);
    insight.shapeProperties.contentAlignment='TOP';
    insight.shapeProperties.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
    insight.shapeProperties.outline={propertyState:'NOT_RENDERED'};
  }
  return {...slide,nodes};
}

/** Reflow the captured supporting slide without changing its semantic fields. */
export function supportingSlideLayout(slide,fields,variant) {
  const nodes=clone(slide.nodes);
  const byField=field=>nodes.find(node=>node.field===field);
  const byOrdinal=ordinal=>nodes.find(node=>node.key.endsWith('_slide_'+ordinal));
  const move=(node,x,y,w,h)=>{
    place(node,x,y,w,h);
    return node;
  };
  const textBox=(node,x,y,w,h,{size,alignment,bold}={})=>{
    move(node,x,y,w,h);
    delete node.nativeLayout;
    node.text.insets={left:0,right:0,top:0,bottom:0};
    if(size)type(node,size);
    if(alignment)node.text.paragraphStyle.alignment=alignment;
    if(bold!==undefined){
      for(const style of [node.text.style,...(node.text.runs||[]).map(run=>run.style),
        ...(node.text.paragraphTemplates||[]).map(paragraph=>paragraph.style)]){
        style.bold=bold;
        if(style.weightedFontFamily)style.weightedFontFamily.weight=bold?700:400;
      }
    }
    return node;
  };
  const panel=(node,x,y,w,h,radius)=>{
    move(node,x,y,w,h);
    node.cornerRadiusPt=radius;
    return node;
  };
  if(variant==='E-BAND'){
    // Give the two numbers equal weight and align their explanatory columns.
    for(const [index,x] of [[1,42],[2,368]]){
      const metric='metric_'+index;
      panel(byOrdinal(index===1?6:9),x,109,310,84,12);
      textBox(byField(metric+'_label'),x+17,124,276,19,{alignment:'START'});
      textBox(byField(metric+'_value'),x+17,147,276,35,{size:24,alignment:'START'});
    }
    textBox(byOrdinal(12),42,216,310,23);
    textBox(byField('support_insight'),42,241,291,54);
    textBox(byOrdinal(14),368,216,310,23);
    textBox(byField('support_measure'),368,241,291,54);
    panel(byOrdinal(16),42,307,636,40,8);
    textBox(byField('support_takeaway'),58,318,604,27);
    return {...slide,nodes};
  }

  const checks=fields.investigation_focus.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const examples=fields.investigation_scope.split(/\r?\n/).map(line=>line.trim()).filter(Boolean)
    .map(line=>/^(.+?:)[ \t]+(.+)$/.exec(line));
  if(checks.length!==3||examples.length!==3||examples.some(example=>!example))
    throw new PrototypeError('SUPPORTING_LAYOUT_CONTENT_REQUIRED',
      'The card layout needs three separate checks and three separate use cases written as “Name: action”. Choose the original layout for other content.',422);

  const segment=(template,key,displayText,continuation,x,y,w,h,format)=>{
    const node=clone(template);
    node.key=key;
    node.displayText=displayText;
    node.continuation=continuation;
    return textBox(node,x,y,w,h,format);
  };
  const primary=byField('investigation_focus'),scope=byField('investigation_scope');
  const footer=panel(byOrdinal(9),42,347,636,35,7);
  const divider=move(clone(footer),426,133,0.8,50);
  divider.key='shared_checks_divider';
  divider.shapeType='RECTANGLE';
  divider.shapeProperties.shapeBackgroundFill.solidFill={
    color:clone(primary.text.style.foregroundColor.opaqueColor),alpha:0.32};
  const checkBoxes=checks.map((check,index)=>{
    const [x,width]=[[58,98],[164,118],[296,111]][index];
    return segment(primary,'shared_check_'+index,check,index>0,x,151,width,31,{size:14.5});
  });
  const cards=examples.flatMap(([,heading,action],index)=>{
    const x=42+index*217;
    const background=panel(clone(footer),x,226,202,101,11);
    background.key='use_case_card_'+index;
    return [background,
      segment(scope,'use_case_title_'+index,heading,index>0,x+15,242,172,26,{size:16,bold:true}),
      segment(scope,'use_case_action_'+index,action,true,x+15,270,172,44,{size:13.5,bold:false})];
  });
  return {...slide,nodes:[
    byField('investigation_title'),byField('investigation_subtitle'),byOrdinal(3),
    panel(byOrdinal(4),42,112,636,92,18),
    textBox(byOrdinal(5),58,131,350,18),...checkBoxes,divider,
    textBox(byField('investigation_body'),450,150,211,38,{size:14}),
    ...cards,footer,textBox(byField('investigation_decision_note'),53,357,614,23),
  ]};
}

/** Three steps for a scenario the customer can try. Use styling from the approved master. */
export function workflowWalkthroughLayout(source) {
  const field=key=>source.nodes.find(node=>node.field===key);
  const object=ordinal=>source.nodes.find(node=>node.key.endsWith('_slide_'+ordinal));
  const panel=(donor,key,x,y,width,height,radius)=>{
    const node=clone(donor);
    node.key=key;
    place(node,x,y,width,height);
    node.cornerRadiusPt=radius;
    return node;
  };
  const textBox=(donor,key,x,y,width,height,size,bold=false)=>{
    const node=clone(donor);
    node.key=node.field='walkthrough_'+key;
    place(node,x,y,width,height);
    delete node.nativeLayout;
    node.shapeProperties.contentAlignment='TOP';
    node.text.plain='';
    node.text.runs=[];
    node.text.paragraphTemplates=[];
    node.text.insets={left:0,right:0,top:0,bottom:0};
    node.text.paragraphStyle.alignment='START';
    node.text.style.bold=bold;
    if(node.text.style.weightedFontFamily)node.text.style.weightedFontFamily.weight=bold?700:400;
    type(node,size);
    return node;
  };
  const cardText=field('investigation_scope'),accent=clone(object(3));
  place(accent,42,90,54,4);
  const steps=[1,2,3].flatMap(step=>{
    const x=42+(step-1)*217;
    return [
      panel(object(9),'walkthrough_card_'+step,x,210,202,117,11),
      textBox(cardText,'step_'+step+'_title',x+15,225,172,36,16,true),
      textBox(cardText,'step_'+step+'_body',x+15,264,172,54,13.5),
    ];
  });
  return {...source,role:'workflow_walkthrough',sourceRole:source.role,nodes:[
    textBox(field('investigation_title'),'title',42,36,636,48,25,true),accent,
    panel(object(4),'walkthrough_context_panel',42,110,636,80,14),
    textBox(field('investigation_body'),'context',58,130,604,47,15),
    ...steps,
    panel(object(9),'walkthrough_outcome_panel',42,347,636,36,7),
    textBox(cardText,'outcome',55,357,610,23,12.5),
  ]};
}

/** Keep the approved roadmap fields, artwork and links in a two-by-two grid. */
export function roadmapCardLayout(slide) {
  const layout=clone(slide);
  const fields=new Map(layout.nodes.filter(node=>node.field).map(node=>[node.field,node]));
  const byOrdinal=ordinal=>layout.nodes.find(node=>node.key.endsWith('_slide_'+ordinal));
  const move=(node,x,y,w,h)=>{
    place(node,x,y,w,h);
    return node;
  };
  const rgb=hex=>Object.fromEntries(['red','green','blue'].map((channel,i)=>[channel,parseInt(hex.slice(1+i*2,3+i*2),16)/255]));
  const {primary,secondary}=brandTokens.colors;
  const fill=rgb(primary.licorice),edge=rgb(secondary.cactus),fern=rgb(primary.fern);
  const outline=Object.fromEntries(Object.keys(fern).map(channel=>[channel,fern[channel]*0.72+edge[channel]*0.28]));
  const cards=[];
  for(let i=1;i<=4;i++){
    const x=28+((i-1)%2)*340,y=82+Math.floor((i-1)/2)*138;
    const field=suffix=>fields.get('summary_phase_'+i+'_'+suffix);
    const card={
      key:'roadmap_card_'+i,kind:'shape',shapeType:'ROUND_RECTANGLE',cornerRadiusPt:10,
      shapeProperties:{
        shapeBackgroundFill:{propertyState:'RENDERED',solidFill:{color:{rgbColor:fill},alpha:0.21}},
        outline:{propertyState:'RENDERED',outlineFill:{solidFill:{color:{rgbColor:outline}}},
          weight:{magnitude:0.8,unit:'PT'},dashStyle:'SOLID'},
      },
    };
    cards.push(
      move(card,x,y,324,124),
      move(byOrdinal(3+(i-1)*7),x+14,y+12,24,24),
      move(field('number'),x+14,y+12,24,24),
      move(field('title'),x+14,y+46,296,22),
      move(field('outcome'),x+14,y+68,296,25),
      move(field('resource'),x+14,y+94,296,20),
      move(field('timeframe'),x+46,y+17,264,25),
    );
  }
  return {...layout,nodes:[
    byOrdinal(1),byOrdinal(2),...cards,byOrdinal(31),
    fields.get('shared_direction_label'),fields.get('shared_direction'),
  ]};
}

/** Dynamic wording must never inherit a different topic's hyperlink. */
export function dynamicTextModel(model,{dark=false,url=null}={}){
  const next=clone(model),clean=style=>{
    const wasLink=!!style.link;delete style.link;
    if(wasLink||['HYPERLINK','FOLLOWED_HYPERLINK'].includes(style.foregroundColor?.opaqueColor?.themeColor)){
      style.underline=false;style.foregroundColor={opaqueColor:{rgbColor:dark?{red:1,green:1,blue:1}:{red:0.09,green:0.12,blue:0.08}}};
    }
    if(url){style.link={url};style.underline=true;}
  };
  clean(next.style);for(const p of next.paragraphTemplates||[])clean(p.style);
  if(url&&dark){
    // The approved dark roadmap uses white underlined resource labels.
    const white={opaqueColor:{rgbColor:{red:1,green:1,blue:1}}};
    next.style.foregroundColor=white;
    for(const p of next.paragraphTemplates||[])p.style.foregroundColor=white;
  }
  return next;
}

export function materialMetricChanges(core){
  return (core.sections?.support_operations?.facts?.metric_table||[]).filter(r=>
    /reply|resolution/i.test(r.metric)&&typeof r.current_value==='number'&&typeof r.year_ago_value==='number'
    &&r.current_value>=0&&r.year_ago_value>=0&&r.current_value!==r.year_ago_value
    &&(r.year_ago_value===0||r.current_value/r.year_ago_value>=2||r.current_value/r.year_ago_value<=0.5)
  ).map(r=>({metric:r.metric,current:r.current_value,yearAgo:r.year_ago_value,unit:r.unit||null,period:r.period,yearAgoPeriod:r.year_ago_period,
    instruction:'Explain or explicitly validate this measured change. Do not assume a cause.'}));
}
