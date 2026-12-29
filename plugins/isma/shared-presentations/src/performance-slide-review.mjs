// Recommendations use the operational layouts only with measured, comparable evidence.
import Native from './native-contract-runtime.mjs';
import {projectPeerBenchmark} from './peer-benchmark-projection.mjs';
import {PrototypeError} from './fixtures.mjs';

const reasons={
  baseline:'Needs six consecutive ticket-volume months with at least two measured values.',
  volume_trend:'Needs two complete, aligned twelve-month ticket series.',
  speed_quality_trend:'Needs a measured first-response or customer-satisfaction trend.',
  peer_comparison:'Needs comparable account and cohort values from one verified scope.',
};

const valid=(series,key)=>!!series&&!Native.trendIssue(series,key);
const measuredBaseline=series=>valid(series,'volume')&&series.values.length>=6
  &&series.values.slice(-6).filter(Number.isFinite).length>=2;

export function performanceSlideReview(core,trendData={},locale) {
  const availability={
    baseline:measuredBaseline(trendData.volume),
    volume_trend:!!trendData.volume?.priorYear&&valid(trendData.volume,'volume'),
    speed_quality_trend:valid(trendData.frt,'frt')||valid(trendData.csat,'csat'),
    peer_comparison:projectPeerBenchmark(core,{locale}).rows.length>0,
  };
  return Object.entries(availability).map(([role,available])=>({role,available,
    ...(available?{}:{reason:reasons[role]})}));
}

export function validatePerformanceSlideOmissions(omissions) {
  if(omissions===undefined)return;
  if(!omissions||typeof omissions!=='object'||Array.isArray(omissions)
    ||Object.entries(omissions).some(([role,reason])=>!Object.hasOwn(reasons,role)||typeof reason!=='string'||reason.length>1500))
    throw new PrototypeError('PERFORMANCE_SLIDE_DECISION_INVALID','Use a brief relevance reason for each omitted evidence slide.',422);
}

export function unreviewedPerformanceSlides(proposal) {
  if(proposal.workflow!=='meeting_prep')return [];
  validatePerformanceSlideOmissions(proposal.performanceSlideOmissions);
  return performanceSlideReview(proposal.research?.core,proposal.trendData,proposal.deckLocale)
    .filter(({role,available})=>available&&!proposal.selectedRoles.includes(role)
      &&!proposal.performanceSlideOmissions?.[role]?.trim());
}
