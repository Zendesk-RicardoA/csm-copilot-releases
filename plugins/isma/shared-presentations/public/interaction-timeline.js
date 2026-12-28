// Group source records for display only. Evidence references and all findings stay intact.
export function interactionTimeline(research){
 const entries=[],selected=(research.interactions||[]).filter(i=>i.kind==='Analyzed call finding');
 for(const item of research.interactions||[])if(item.kind!=='Analyzed call finding'){
  entries.push({key:item.sourceRef,date:item.date||null,kind:item.kind,title:item.details?.title||item.summary,
   summary:item.details?.preview||item.details?.summary||'',records:[item],findings:[]});
 }
 if(selected.length){
  const context=research.callContext||{},date=context.call_at||null;
  entries.push({key:'selected-call:'+context.digest,date,kind:'Analyzed discovery call',
   title:context.call_title||'Selected discovery call',
   summary:selected.find(i=>i.details.category==='goal')?.summary||'Full-call findings are available below.',
   records:selected,findings:selected});
 }
 return entries.sort((a,b)=>a.date&&b.date?String(b.date).localeCompare(String(a.date)):a.date?-1:b.date?1:0);
}
export const interactionDate=value=>{
 if(!value)return 'Date not returned';
 // A date without a timezone stays a source date, with no inferred time conversion.
 const match=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
 return match?match[3]+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(match[2])-1]+' '+match[1]:String(value);
};
