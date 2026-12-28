// Shared layout selection policy, independent of browser and connector code.
export const OPTIONAL_LAYOUT_ROLES=Object.freeze(['investigation_focus','baseline','volume_trend','speed_quality_trend','peer_comparison','supporting_metric:phase_1','supporting_metric:phase_3','maintained_explore','maintained_sla','maintained_knowledge','measurement_plan']);
export const SUPPORTING_LAYOUT_ROLES=Object.freeze(['investigation_focus','supporting_metric:phase_1','maintained_explore','maintained_sla','supporting_metric:phase_3','maintained_knowledge','workflow_walkthrough']);

const layoutAlternatives=Object.freeze({
  'supporting_metric:phase_1':Object.freeze({id:'E-BAND',label:'Side-by-side metrics'}),
  'supporting_metric:phase_3':Object.freeze({id:'E-BAND',label:'Side-by-side metrics'}),
  investigation_focus:Object.freeze({id:'C-BAND',label:'Shared checks and use-case cards'}),
  volume_trend:Object.freeze({id:'T-BAND',label:'Full-width chart with takeaways below'}),
  closing_summary:Object.freeze({id:'S-CARDS',label:'Four phase cards'}),
});

export function slideLayoutOptions(role) {
  const alternate=Object.hasOwn(layoutAlternatives,role)&&layoutAlternatives[role];
  return alternate?[alternate]:[];
}

export function slideLayoutVariantIssue(proposal) {
  const primary=proposal.layoutVariants;
  const supports=(role,id)=>slideLayoutOptions(role).some(option=>option.id===id);
  if(primary!==undefined&&(!primary||typeof primary!=='object'||Array.isArray(primary)
    ||Object.entries(primary).some(([role,id])=>!proposal.selectedRoles.includes(role)||!supports(role,id))))
    return 'Choose an approved layout for a selected slide.';
  if(proposal.additionalSupportingSlides.some(item=>item.layoutVariant!==undefined&&!supports(item.role,item.layoutVariant)))
    return 'Choose an approved layout for this additional supporting slide.';
  return null;
}

// The neutral reference portrait is a demo asset, never a real presenter identity.
export const DEMO_ONLY_PRESENTER_ARTWORK=Object.freeze(['s01_slide_8']);

export const MAINTAINED_LAYOUT_PHASES=Object.freeze({maintained_explore:1,maintained_sla:2,maintained_knowledge:3});
export function maintainedDecisionIssue(proposal){
  if(proposal.workflow!=='meeting_prep')return null;
  const choices=proposal.librarySlideDecisions,roles=Object.keys(MAINTAINED_LAYOUT_PHASES);
  if(!Array.isArray(choices)||choices.length!==roles.length||new Set(choices.map(item=>item?.role)).size!==roles.length)
    return 'Record whether each maintained product slide is relevant, with its phase, source evidence and reason.';
  const refs=new Set((proposal.evidence||[]).map(item=>item.id));
  for(const choice of choices){
    if(!roles.includes(choice?.role)||typeof choice.include!=='boolean'||!Number.isInteger(choice.phase)||choice.phase<1||choice.phase>4
      ||typeof choice.reason!=='string'||!choice.reason.trim()||choice.reason.length>1500
      ||!Array.isArray(choice.source_refs)||!choice.source_refs.length||choice.source_refs.some(ref=>!refs.has(ref)))
      return 'Link every maintained-slide decision to this account evidence and explain its relevance or omission.';
    const primary=proposal.selectedRoles.includes(choice.role),extra=(proposal.additionalSupportingSlides||[]).filter(item=>item.role===choice.role);
    if(choice.include!==(primary||extra.length>0)||choice.include&&!(primary&&choice.phase===MAINTAINED_LAYOUT_PHASES[choice.role]||extra.some(item=>item.phase===choice.phase)))
      return 'Keep maintained-slide choices, phase placement and the actual selected slides consistent.';
  }
  return null;
}
