// Local-only evidence rendering. Source text is data, never HTML or instructions.
export const evidenceTitles={
  account_header:'Account overview',cta_context:'Customer actions',company_profile:'Company profile',
  commercial_footprint:'Subscriptions and contract dates',product_footprint:'Products and observed use',
  adoption_gaps:'Adoption opportunities',team_and_setup:'Team and configuration',tech_stack:'Connected tools',
  support_operations:'Support performance',recent_conversations:'Recent conversations',
  source_states:'Source coverage',source_gaps:'Missing evidence and coverage limits',call_specific_context:'Conversation context'
};
const stateText={checked:'Verified source read',partially_checked:'Only the stated coverage was checked',
  missing:'Value not returned',no_data:'No records returned in this read',not_applicable:'Not applicable',
  not_run:'Read did not run',not_assessed:'Not checked',unavailable:'Source unavailable',timed_out:'Read timed out',
  timeout:'Read timed out',read_failed:'Source read failed',query_failed:'Source read failed',
  requires_selected_call:'Selected-call findings are not available',definition_gap:'Definition not verified',
  conflicting:'Conflicting evidence',missing_cohort:'Comparison group not established',
  not_established:'Not established by the available evidence',historical:'Historical record; current use is not established'};
export function evidenceLabel(value){
  return evidenceTitles[value]||String(value).replaceAll('_',' ').replace(/\b(csm|crm|cta|sla|sso|api|arr|csat)\b/gi,m=>m.toUpperCase());
}
export function readableGap(value){
  const text=String(value),at=text.lastIndexOf(':'),state=text.slice(at+1);
  if(at<0||!stateText[state])return text;
  const path=text.slice(0,at).split('/').map(part=>evidenceLabel(part.trim())).join(' › ');
  return path+': '+stateText[state]+'.';
}
export function evidenceValue(value,path=''){
  if(value===null||value===undefined||value==='')return 'Not returned';
  if(typeof value==='boolean')return value?'Yes':'No';
  if(typeof value==='number')return Number.isFinite(value)
    ?new Intl.NumberFormat('en-US',/net.?arr.?usd/i.test(path)?{style:'currency',currency:'USD',maximumFractionDigits:2}:{maximumFractionDigits:2}).format(value)
    :'Not returned';
  return stateText[value]||String(value);
}
// Complete fallback for an older evidence result. No field, empty array or null is discarded.
export function evidenceRows(value,path=[],out=[]){
  if(Array.isArray(value)){
    if(!value.length)out.push([path.join(' › '),'No items returned']);
    else value.forEach((item,index)=>evidenceRows(item,[...path,String(index+1)],out));
  }else if(value&&typeof value==='object'){
    const entries=Object.entries(value);
    if(!entries.length)out.push([path.join(' › '),'No fields returned']);
    for(const[key,item]of entries)evidenceRows(item,[...path,evidenceLabel(key)],out);
  }else out.push([path.join(' › '),evidenceValue(value,path.join(' '))]);
  return out;
}
function cells(line){
  const text=line.trim().replace(/^\|/,'').replace(/\|$/,'');
  return text.split(/(?<!\\)\|/).map(value=>value.trim().replaceAll('\\|','|'));
}
const separator=line=>/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
export function markdownBlocks(markdown){
  const lines=String(markdown||'').split(/\r?\n/),blocks=[];
  for(let index=0;index<lines.length;){
    const line=lines[index];
    if(!line.trim()){index++;continue;}
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);
    if(heading){blocks.push({kind:'heading',level:heading[1].length,text:heading[2]});index++;continue;}
    if(line.trim().startsWith('|')&&separator(lines[index+1]||'')){
      const headers=cells(line),rows=[];index+=2;
      while(index<lines.length&&lines[index].trim().startsWith('|'))rows.push(cells(lines[index++]));
      blocks.push({kind:'table',headers,rows});continue;
    }
    const list=/^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
    if(list){
      const ordered=/^\s*\d+\./.test(line),items=[];
      while(index<lines.length){
        const match=/^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(lines[index]);
        if(!match||/^\s*\d+\./.test(lines[index])!==ordered)break;
        items.push(match[1]);index++;
      }
      blocks.push({kind:'list',ordered,items});continue;
    }
    const paragraph=[line];index++;
    while(index<lines.length&&lines[index].trim()&&!/^#{1,6}\s|^\s*[-*]\s|^\s*\d+\.\s|^\s*\|/.test(lines[index]))paragraph.push(lines[index++]);
    blocks.push({kind:'paragraph',text:paragraph.join('\n')});
  }
  return blocks;
}
const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
function inline(parent,text){
  // Use DOM text nodes for source HTML, including script tags. Only this small Markdown subset is interpreted.
  const token=/(<br\s*\/?>|\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^\s)]+)\))/gi;let at=0;
  for(const match of String(text).matchAll(token)){
    parent.append(document.createTextNode(text.slice(at,match.index)));
    if(/^<br/i.test(match[0]))parent.append(element('br'));
    else if(match[2])parent.append(element('strong',match[2]));
    else if(match[3])parent.append(element('code',match[3]));
    else{
      let valid=false;try{valid=['https:','http:'].includes(new URL(match[5]).protocol);}catch{}
      if(valid){const link=element('a',match[4]);link.href=match[5];link.target='_blank';link.rel='noopener noreferrer';parent.append(link);}
      else parent.append(document.createTextNode(match[0]));
    }
    at=match.index+match[0].length;
  }
  parent.append(document.createTextNode(text.slice(at)));
}
export function evidenceTable(headers,rows,caption){
  const wrap=element('div');wrap.className='evidence-table-wrap';wrap.tabIndex=0;
  const table=element('table');table.className='evidence-table';
  if(caption)table.append(element('caption',caption));
  const head=element('thead'),tr=element('tr');
  for(const text of headers){const cell=element('th');cell.scope='col';inline(cell,text);tr.append(cell);}
  head.append(tr);table.append(head);
  const body=element('tbody');
  for(const row of rows){const tr=element('tr');for(const text of row){const cell=element('td');inline(cell,text);tr.append(cell);}body.append(tr);}
  table.append(body);wrap.append(table);return wrap;
}
export function renderEvidenceMarkdown(markdown,{omitTitle=false}={}){
  const fragment=document.createDocumentFragment();let firstHeading=true,title='';
  for(const block of markdownBlocks(markdown)){
    if(block.kind==='heading'){
      title=block.text;
      if(!(firstHeading&&omitTitle))fragment.append(element(block.level<=3?'h3':'h4',block.text));
      firstHeading=false;
    }else if(block.kind==='table')fragment.append(evidenceTable(block.headers,block.rows,title));
    else if(block.kind==='list'){const list=element(block.ordered?'ol':'ul');for(const text of block.items){const item=element('li');inline(item,text);list.append(item);}fragment.append(list);}
    else{const paragraph=element('p');inline(paragraph,block.text);fragment.append(paragraph);}
  }
  return fragment;
}
export function renderEvidenceResearch(target,research){
  target.replaceChildren();
  const sections=research.display?.sections||[];
  if(sections.length){
    for(const section of sections){
      const panel=element('details'),summary=element('summary',evidenceTitles[section.id]||evidenceLabel(section.id));
      if(section.id==='account_header')panel.open=true;
      panel.append(summary,renderEvidenceMarkdown(section.markdown,{omitTitle:true}));
      const detail=research.details?.sections?.find(item=>item.id===section.id);
      if(detail&&detail.markdown!==section.markdown){
        const more=element('details');more.className='evidence-detail';more.append(element('summary','All returned evidence for this section'),renderEvidenceMarkdown(detail.markdown,{omitTitle:true}));panel.append(more);
      }
      target.append(panel);
    }
  }else for(const[key,section]of Object.entries(research.core.sections)){
    const panel=element('details');panel.append(element('summary',evidenceLabel(key)),evidenceTable(['Evidence','Returned value'],evidenceRows(section.facts)));
    if(section.note)panel.append(element('p',section.note));target.append(panel);
  }
}
