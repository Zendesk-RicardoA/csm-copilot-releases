import {PrototypeError} from './fixtures.mjs';

const defaultLocales={en:'en-US',es:'es-ES'};

export function deckLocale(value='en') {
  const match=typeof value==='string'&&/^(en|es)(?:-([a-z]{2}|\d{3}))?$/i.exec(value.trim());
  if(!match)throw new PrototypeError('DECK_LANGUAGE_UNSUPPORTED','Choose English or Spanish for the presentation.',422);
  const language=match[1].toLowerCase();
  return match[2]?language+'-'+match[2].toUpperCase():defaultLocales[language];
}

export function deckLanguage(locale) {
  return deckLocale(locale).slice(0,2);
}

export function formatDeckNumber(value,locale,options={}) {
  return new Intl.NumberFormat(deckLocale(locale),{useGrouping:'always',...options}).format(value);
}

export function formatDeckMonth(period,locale,{year=false}={}) {
  const match=/^(\d{4})-?(0[1-9]|1[0-2])$/.exec(period);
  if(!match)return period;
  const [,y,m]=match;
  return new Intl.DateTimeFormat(deckLocale(locale),{
    month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC',
  }).format(new Date(y+'-'+m+'-01T00:00:00Z'));
}

// Keys identify approved template objects, not arbitrary matching words in customer copy.
// Each source run is paired with its replacement to retain styles and links.
const repeatedLabels=[
  [['s02_layout_2'],'Agenda','Agenda'],
  [['s03_slide_11'],'What we’ve heard','Lo que escuchamos'],
  [['s03_slide_12'],'Main goal and priority pain points','Objetivo y prioridades'],
  [['s05_slide_48','s06_slide_6','s07_slide_29'],'What this means','Qué significa'],
  [['s05_slide_49'],'Illustrative values for visual regression only; not customer data.','Cifras de ejemplo para revisar el diseño.'],
  [['s06_slide_7','s07_slide_30'],'Illustrative values for visual regression only; not customer or peer data.','Cifras de ejemplo para revisar el diseño.'],
  [['s06_slide_8'],'Median first reply time (hours)','Mediana de la primera respuesta (h)'],
  [['s06_slide_9'],'Lower is better','Menos es mejor'],
  [['s06_slide_10'],'CSAT (%)','CSAT (%)'],
  [['s06_slide_11'],'Higher is better','Más es mejor'],
  [['s06_slide_89'],'Current monthly','Mes actual'],
  [['s06_slide_91'],'Peer average','Media de pares'],
  [['s06_slide_93','s07_slide_34'],'Top performer','Mejor resultado'],
  [['s07_slide_31'],'Metric','Métrica'],
  [['s07_slide_32'],'Current','Actual'],
  [['s07_slide_33'],'Average','Media'],
  [['s08_slide_5'],'START WITH','PARA EMPEZAR'],
  [['s09_slide_8','s20_slide_4'],'Customer success roadmap','Plan de éxito del cliente'],
  [['s10_slide_10','s13_slide_10','s15_slide_10','s18_slide_10'],'We will focus on','En qué nos centramos'],
  [['s10_slide_12','s13_slide_12','s15_slide_12','s18_slide_12'],'Success looks like','Qué esperamos lograr'],
  [['s10_slide_15','s13_slide_15','s15_slide_15','s18_slide_15'],'Next steps','Próximos pasos'],
  [['s11_slide_12','s16_slide_12'],'Insight','Hallazgo'],
  [['s11_slide_14','s16_slide_14'],'How we will measure','Cómo lo mediremos'],
  [['s22_slide_10'],'Additional Resources','Recursos adicionales'],
  [['s01_slide_6','s01_slide_17','s02_slide_18','s03_slide_12'],'PROGRESS','AVANCE'],
  [['s01_slide_18','s02_slide_6','s02_slide_19','s03_slide_13'],'OPPORTUNITIES','OPORTUNIDADES'],
  [['s01_slide_19','s02_slide_20','s03_slide_8','s03_slide_14'],'FOCUS','PRIORIDADES'],
  [['s01_slide_20','s02_slide_21','s03_slide_15'],'CALL PLAN','PLAN DE REUNIÓN'],
];
const templateCopy=new Map();
for(const [keys,source,target] of repeatedLabels)for(const key of keys)
  templateCopy.set(key,{...templateCopy.get(key),[source]:target});

templateCopy.set('s02_slide_1',{
  'Align on the goal':'Acordar el objetivo',
  'Confirm the desired outcome and priority pain points':'Confirmar el resultado esperado y los problemas prioritarios',
  'Establish the baseline':'Establecer el punto de partida',
  'Review ticket volume, reply, resolution, and handoff measures':'Revisar el volumen de tickets, las respuestas, la resolución y las derivaciones',
  'Recommendations':'Recomendaciones',
  'Connect each phase to the right Zendesk enablers':'Elegir las funciones de Zendesk adecuadas para cada fase',
  'Confirm success measures':'Confirmar cómo mediremos el éxito',
  'Agree proposed actions, owners, and review cadence':'Acordar acciones, responsables y fechas de revisión',
  'Keep useful guidance close':'Tener a mano los recursos',
  'Use references linked to each phase':'Consultar los recursos de cada fase',
});
templateCopy.set('s22_slide_1',{
  'HELP CENTER AND COMMUNITY':'AYUDA Y COMUNIDAD',
  'The #1 place to find information, guides, good practices, tips and tricks.':'Tu fuente n.º 1 de información, guías, buenas prácticas y consejos.',
});
templateCopy.set('s22_slide_2',{
  'ZENDESK ADVOCACY':'SOPORTE DE ZENDESK',
  'Our technical experts are here to help you.':'Nuestro equipo técnico está aquí para ayudarte.',
});
templateCopy.set('s22_slide_3',{
  'EXPLORE RECIPES':'GUÍAS DE EXPLORE',
  'Follow this section to stay up to date with new recipes for your reports. Includes instructions.':'Consulta nuevas guías para crear tus informes.',
  'Step by Step!':'Incluyen instrucciones paso a paso.',
});
templateCopy.set('s22_slide_5',{
  'ZENDESK TRAINING & CERTIFICATION':'CERTIFICACIÓN',
  'Courses for agents, administrators and developers, on all':'Cursos para agentes, administradores y desarrolladores',
  'products from':'del catálogo',
  'Zendesk.':'Zendesk.',
});

export function deckTemplateWording(locale) {
  return deckLanguage(locale)==='es'?[...templateCopy].map(([key,wording])=>[key,{...wording}]):[];
}

function missingTemplateCopy(node) {
  throw new PrototypeError('DECK_LANGUAGE_LABEL_REQUIRED','Review the Spanish template text for '+node.key+'.',422);
}

export function localizedTemplateText(node,locale) {
  const model=node.text;
  const source=model?.plain;
  if(!source?.trim()||node.field||node.series||deckLanguage(locale)!=='es'||node.key.startsWith('library_')
    ||source.trimStart().startsWith('©')||!/\p{Letter}/u.test(source))return model;
  const wording=templateCopy.get(node.key);
  if(!wording)missingTemplateCopy(node);
  const runs=model.runs?.length?model.runs:[{start:0,end:source.length}];
  let cursor=0;
  let plain='';
  const translated=runs.map(run=>{
    const separator=source.slice(cursor,run.start);
    const segment=source.slice(run.start,run.end);
    const key=segment.trim();
    if(separator.trim()||key&&!Object.hasOwn(wording,key))missingTemplateCopy(node);
    plain+=separator;
    const start=plain.length;
    plain+=key?segment.replace(key,wording[key]):segment;
    cursor=run.end;
    return {...run,start,end:plain.length};
  });
  const tail=source.slice(cursor);
  if(tail.trim())missingTemplateCopy(node);
  return {...model,plain:plain+tail,runs:model.runs?.length?translated:model.runs};
}
