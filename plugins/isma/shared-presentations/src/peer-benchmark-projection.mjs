import {createHash} from 'node:crypto';
import {deckLanguage,deckLocale,formatDeckNumber} from './deck-language.mjs';
import {PrototypeError} from './fixtures.mjs';

const peerSource='PRESENTATION.SUCCESS.BULLSEYE_VALUE_SELLING';
const metricDefinitions={
  'Tickets solved':{unit:'tickets',es:'Tickets resueltos'},
  'CSAT score':{unit:'percent',es:'CSAT'},
  'Median first reply time':{unit:'hours',es:'Mediana de primera respuesta'},
  'Median full resolution time':{unit:'hours',es:'Mediana de resolución completa'},
  'Solved tickets per agent':{unit:'tickets per agent',es:'Tickets resueltos por agente'},
  'Zero-reply tickets':{unit:'percent',es:'Tickets sin respuesta'},
  'Reopen rate':{unit:'percent',es:'Tasa de reapertura'},
};
const copyByLanguage={
  en:{title:'Peer comparison',metric:'Metric',account:'Account',median:'Peer median (P50)',
    p25:'Peer 25th percentile (P25)',p75:'Peer 75th percentile (P75)',missing:'Not available',
    allChannels:'All channels',allReplies:'All tickets',accounts:'accounts',
    insight:'The peer median is a reference for this group.',
  },
  es:{title:'Comparación con cuentas similares',metric:'Métrica',account:'Cuenta',median:'Mediana del grupo (P50)',
    p25:'Percentil 25 (P25)',p75:'Percentil 75 (P75)',missing:'Sin datos',
    allChannels:'Todos los canales',allReplies:'Todos los tickets',accounts:'cuentas',
    insight:'La mediana es un valor de referencia para este grupo.',
  },
};
const spanishCohortParts=new Map([
  ['Retail, Distribution & CPG','Comercio minorista, distribución y bienes de consumo'],
  ['Energy, Utilities & Natural Resources','Energía, servicios públicos y recursos naturales'],
  ['3. Medium Volume','volumen medio'],
  ['adopted live channels','con canales en tiempo real'],
]);
const cohortLabel=(cohort,language)=>language==='es'
  ?cohort.replace(/Retail, Distribution & CPG|Energy, Utilities & Natural Resources|3\. Medium Volume|adopted live channels/g,
    part=>spanishCohortParts.get(part)).replace(/ & /g,' · ')
  :cohort;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reference=(kind,sourceDigest,value)=>kind+':'+hash([sourceDigest,value]).slice(0,24);
const isText=value=>typeof value==='string'&&value.trim().length>0;
const isAll=value=>isText(value)&&value.trim().toLowerCase()==='all';
const isValue=(value,unit)=>Number.isFinite(value)&&value>=0&&(unit!=='percent'||value<=100);

// Match the exact scope keys in the native account brief display catalog.
function scopeFromRow(row,sourceDigest) {
  const {period=null,cohort=null,channel=null,reply_scope=null,snapshot_date=null,cohort_accounts=null,industry=null}=row;
  const key=JSON.stringify([period,cohort,channel,reply_scope,snapshot_date,cohort_accounts,industry]);
  return {ref:reference('peer',sourceDigest,key),period,cohort,channel,reply_scope,snapshot_date,cohort_accounts,industry};
}

function completeScope(scope) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(scope.period)&&isText(scope.cohort)&&isText(scope.channel)
    &&isText(scope.reply_scope)&&Number.isSafeInteger(scope.cohort_accounts)&&scope.cohort_accounts>0;
}

function displayValue(value,unit,locale) {
  const suffix=unit==='percent'?'%':unit==='hours'?' h':'';
  return formatDeckNumber(value,locale,{maximumFractionDigits:unit==='tickets'?0:1})+suffix;
}

/** Convert an already verified native account snapshot into peer-only review and slide copy. */
export function projectPeerBenchmark(core,{locale='en-US',scopeRef,metrics,quartile}={}) {
  locale=deckLocale(locale);
  const language=deckLanguage(locale),copy=copyByLanguage[language];
  if(core?.contract!=='AccountIntelligenceCoreV1'||core.account?.identity_state!=='authoritative'||!isText(core.account.display_name))
    throw new PrototypeError('PEER_ACCOUNT_EVIDENCE_REQUIRED','Use the current verified account brief for peer comparison.',422);
  if((metrics!==undefined&&(!Array.isArray(metrics)||!metrics.length||metrics.some(name=>!isText(name))||new Set(metrics).size!==metrics.length))
    ||(quartile!==undefined&&!['p25','p75'].includes(quartile))||(scopeRef!==undefined&&!/^peer:[a-f0-9]{24}$/.test(scopeRef)))
    throw new PrototypeError('PEER_SELECTION_INVALID','Choose a current peer scope, distinct metrics and an optional P25 or P75 comparison.',422);

  const native=core.sections?.support_operations?.facts?.peer_benchmarks;
  const sourceDigest=hash(core),groups=new Map();
  const result={state:'unavailable',locale,scope:null,scopes:[],title:copy.title,subtitle:'',
    headers:[copy.metric,copy.account,copy.median],rows:[],insight:copy.insight,gaps:[],evidence:null};
  if(native?.source!==peerSource||!['checked','partially_checked'].includes(native.state)||!Array.isArray(native.comparisons)){
    result.gaps.push({code:'peer_source_unavailable',sourceState:native?.state??'not_assessed'});
    return result;
  }
  for(const row of native.comparisons){
    if(row?.source!==peerSource||!isText(row.metric))continue;
    const scope=scopeFromRow(row,sourceDigest);
    if(!groups.has(scope.ref))groups.set(scope.ref,{scope,metrics:new Map()});
    const group=groups.get(scope.ref);
    if(!group.metrics.has(row.metric))group.metrics.set(row.metric,[]);
    group.metrics.get(row.metric).push(row);
  }
  result.scopes=[...groups.values()].map(({scope})=>scope);
  if(native.source_limit_reached===true)result.gaps.push({code:'peer_source_limit_reached'});

  const overall=result.scopes.filter(scope=>completeScope(scope)&&isAll(scope.channel)&&isAll(scope.reply_scope));
  const scoped=scopeRef?groups.get(scopeRef):overall.length===1&&native.source_limit_reached!==true?groups.get(overall[0].ref):null;
  if(!scoped||!completeScope(scoped.scope)){
    result.gaps.push({code:scopeRef?'peer_scope_unavailable':overall.length?'peer_scope_selection_required':'peer_overall_scope_unavailable'});
    return result;
  }
  result.scope=scoped.scope;
  const [year,month]=scoped.scope.period.split('-').map(Number);
  const period=new Intl.DateTimeFormat(locale,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,month-1,1)));
  const cohortCount=formatDeckNumber(scoped.scope.cohort_accounts,locale,{maximumFractionDigits:0});
  const channel=isAll(scoped.scope.channel)?copy.allChannels:scoped.scope.channel;
  const replies=isAll(scoped.scope.reply_scope)?copy.allReplies:scoped.scope.reply_scope;
  result.subtitle=`${period} · ${cohortCount} ${copy.accounts} · ${channel} / ${replies}\n${cohortLabel(scoped.scope.cohort,language)}`;

  for(const metric of metrics??scoped.metrics.keys()){
    const definition=Object.hasOwn(metricDefinitions,metric)?metricDefinitions[metric]:undefined;
    const observations=scoped.metrics.get(metric)??[];
    const [row]=observations;
    if(observations.length!==1||!definition||row.state!=='checked'||row.unit!==definition.unit
      ||!isValue(row.current_value,row.unit)||!isValue(row.p50,row.unit)){
      result.gaps.push({code:'peer_metric_not_comparable',metric,sourceState:observations.length>1?'conflicting':row?.state??'missing'});
      continue;
    }
    const {unit,current_value:currentValue,p50}=row;
    const p25=isValue(row.p25,unit)&&row.p25<=p50?row.p25:null;
    const p75=isValue(row.p75,unit)&&row.p75>=p50?row.p75:null;
    result.rows.push({metric,label:language==='es'?definition.es:metric,currentValue,p50,p25,p75,unit,
      direction:row.direction??null,account:displayValue(currentValue,unit,locale),cohortP50:displayValue(p50,unit,locale),
    });
  }
  const displayedQuartile=quartile&&result.rows.some(row=>row[quartile]!==null)?quartile:null;
  if(displayedQuartile)result.headers.push(copy[displayedQuartile]);
  for(const row of result.rows){
    if(quartile&&row[quartile]===null)result.gaps.push({code:'peer_quartile_unavailable',metric:row.metric,statistic:quartile});
    if(displayedQuartile)row.quartile=row[displayedQuartile]===null?copy.missing:displayValue(row[displayedQuartile],row.unit,locale);
  }
  if(result.rows.length){
    result.state=result.gaps.length?'partial':'ready';
    result.evidence={source:peerSource,accountName:core.account.display_name,sourceDigest,scopeRef:scoped.scope.ref,
      metricRefs:result.rows.map(row=>reference('metric',sourceDigest,row.metric)),statistic:'p50',quartile:displayedQuartile,
      sourceLimitReached:native.source_limit_reached===true,
    };
  }
  return result;
}
