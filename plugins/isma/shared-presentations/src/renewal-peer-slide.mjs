import {readApprovedDesign} from './design-library.mjs';
import {deckLanguage} from './deck-language.mjs';
import {PrototypeError} from './fixtures.mjs';
import Native from './native-contract-runtime.mjs';

export const RENEWAL_PEER_ROLE='renewal_peer_comparison';
const columns=['label','account','cohortP50','quartile'];
const isText=value=>typeof value==='string'&&value.trim().length>0;
const reject=()=>{throw new PrototypeError('PEER_BENCHMARK_EVIDENCE_REQUIRED','Choose a verified peer comparison with explicit P50 and any selected percentile.',422);};

// Derive the native table and takeaways from the approved peer layout.
// Read-only data fields are unrelated to the three renewal template roles.
export function buildPeerComparisonSlide(comparison,{role=RENEWAL_PEER_ROLE,locale=comparison?.locale}={}) {
  const unavailable=comparison===undefined&&role===RENEWAL_PEER_ROLE;
  if(!unavailable&&(!['ready','partial'].includes(comparison?.state)||!comparison.evidence
    ||comparison.evidence.statistic!=='p50'||![null,'p25','p75'].includes(comparison.evidence.quartile)
    ||!isText(comparison.title)||!isText(comparison.subtitle)||!isText(comparison.insight)
    ||!Array.isArray(comparison.rows)||!comparison.rows.length
    ||!Array.isArray(comparison.headers)||comparison.headers.length!==(comparison.evidence.quartile?4:3)
    ||comparison.headers.some(value=>!isText(value))))reject();
  if(!unavailable&&Native.customerImplicationIssue(comparison.insight))
    throw new PrototypeError('CUSTOMER_IMPLICATION_REVIEW_REQUIRED','Use the reviewed customer takeaway for the verified peer comparison.',422);
  const keys=columns.slice(0,comparison?.headers.length??0);
  if(!unavailable&&comparison.rows.some(row=>!keys.every(key=>isText(row?.[key]))))reject();

  const {design}=readApprovedDesign('meeting_prep');
  const template=design.slides.find(slide=>slide.role==='peer_comparison');
  const nodes=[],fields={};
  const table={left:12,width:437,top:90};
  const panel={left:474,width:225,top:90,height:255};
  function add(sourceSuffix,{key,field,value,left,top,width,height,font,alignment}={}){
    const node=structuredClone(template.nodes.find(node=>node.key==='s07_slide_'+sourceSuffix));
    if(key)node.key=key;
    if(field){
      node.field=field;fields[field]=value;
      node.text.insets={left:0,right:0,top:0,bottom:0};
      if(alignment)node.shapeProperties.contentAlignment=alignment;
      if(field.startsWith('benchmark_takeaway')){
        node.shapeProperties.shapeBackgroundFill={propertyState:'NOT_RENDERED'};
        node.shapeProperties.outline={propertyState:'NOT_RENDERED'};
      }
    }
    if(font){
      const size={magnitude:font,unit:'PT'};
      node.text.style.fontSize=size;
      for(const run of node.text.paragraphTemplates||[])run.style.fontSize=size;
    }
    if(left!==undefined)node.transform.translateX=left;
    if(top!==undefined)node.transform.translateY=top;
    if(width!==undefined)node.transform.scaleX=width/node.size.width.magnitude;
    if(height!==undefined)node.transform.scaleY=height/node.size.height.magnitude;
    nodes.push(node);
    return node;
  }
  if(unavailable){
    const spanish=deckLanguage(locale)==='es';
    add(1,{field:'benchmark_title',value:spanish?'Comparación con cuentas similares':'Peer comparison',left:18,top:15,width:672,height:32,font:22});
    add(2,{field:'benchmark_scope',value:spanish?'No hay datos comparables del grupo.':'Comparable peer data is unavailable.',left:18,top:49,width:672,height:27,font:11});
    add(3,{left:12,top:81});
    return {slide:{...template,role,sourceRole:template.role,nodes},fields};
  }
  add(1,{field:'benchmark_title',value:comparison.title,left:18,top:15,width:672,height:32,font:22});
  add(2,{field:'benchmark_scope',value:comparison.subtitle,left:18,top:49,width:672,height:27,font:11});
  add(3,{left:12,top:81});
  add(4,{...table,height:28});
  const spans=keys.length===4?[[21,124],[151,65],[221,109],[331,109]]:[[21,134],[166,122],[303,132]];
  keys.forEach((name,i)=>add(31+i,{field:'benchmark_column_'+name,value:comparison.headers[i],
    left:spans[i][0],top:table.top+2,width:spans[i][1],height:24,alignment:'MIDDLE'}));
  const rowCount=comparison.rows.length,gap=rowCount<=3?12:rowCount===4?8:3;
  const height=Math.min(56,(207-(rowCount-1)*gap)/rowCount);
  if(height<24)throw new PrototypeError('PEER_BENCHMARK_LAYOUT_FULL','Fewer verified metrics are needed to fit this slide without shrinking the text.',422);
  comparison.rows.forEach((row,index)=>{
    const top=130+index*(height+gap);
    const exampleRow=Math.min(index,2)*6;
    add(9+exampleRow,{key:'benchmark_card_'+index,left:table.left,top,width:table.width,height});
    keys.forEach((name,column)=>add(10+exampleRow+column,{key:'benchmark_cell_'+index+'_'+column,
      field:'benchmark_row_'+(index+1)+'_'+name,value:row[name],left:spans[column][0],top:top+1,
      width:spans[column][1],height:height-2,font:column===0?12:14,alignment:'MIDDLE'}));
  });
  add(27,panel);
  add(28,{left:panel.left+13,top:panel.top+12,width:panel.width-26,height:34});
  add(29,{field:'benchmark_takeaway_heading',value:deckLanguage(locale)==='es'?'Qué significa':'What this means',
    left:panel.left+13,top:panel.top+14,width:panel.width-26,height:28,font:15,alignment:'MIDDLE'});
  const bodyWidth=panel.width-60,bodyHeight=175;
  const body=add(35,{field:'benchmark_takeaway',value:comparison.insight,left:panel.left+30,
    top:panel.top+60,width:bodyWidth,height:bodyHeight,font:11.5,alignment:'TOP'});
  const [lead,...rest]=[...new Intl.Segmenter(locale,{granularity:'sentence'}).segment(comparison.insight)];
  if(rest.length){
    body.displayText=lead.segment.trimEnd()+'\n'+rest.map(item=>item.segment).join('').trimStart();
    body.text.paragraphStyle.spaceBelow={magnitude:8,unit:'PT'};
    if(Native.textFitIssue(body.displayText,{
      widthPt:bodyWidth,heightPt:bodyHeight,fontSizePt:11.5,lineSpacingPct:100,spaceBelowPt:8,
    }))throw new PrototypeError('CONTENT_FIT_RISK','The complete, formatted peer takeaway exceeds the approved panel.',422);
  }
  return {slide:{...template,role,sourceRole:template.role,nodes},fields};
}
