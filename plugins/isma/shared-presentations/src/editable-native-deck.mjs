// Mechanical file transfer of the reviewed native plan. No source content is logged.
import {createHash} from 'node:crypto';
import {sceneFromPlan} from './native-preview.mjs';
const sha=x=>createHash('sha256').update(typeof x==='string'||x instanceof Uint8Array?x:JSON.stringify(x)).digest('hex');
const rgb=f=>{const c=f?.solidFill?.color?.rgbColor||f?.opaqueColor?.rgbColor||f?.rgbColor;return c?['red','green','blue'].map(k=>Math.round((c[k]||0)*255).toString(16).padStart(2,'0')).join('').toUpperCase():null;};
function frame(n){const t=n.transform,w=n.size.width.magnitude,h=n.size.height.magnitude;const p=[[0,0],[w,0],[0,h],[w,h]].map(([x,y])=>[t.translateX+x*t.scaleX+y*t.shearX,t.translateY+x*t.shearY+y*t.scaleY]);const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]);return {x:Math.min(...xs)/72,y:Math.min(...ys)/72,w:(Math.max(...xs)-Math.min(...xs))/72,h:(Math.max(...ys)-Math.min(...ys))/72};}
function merge(target,s,clearLink){Object.assign(target,s);if(clearLink)delete target.link;return target;}
function runOptions(s){
 const family=s.fontFamily||s.weightedFontFamily?.fontFamily||'Inter';
 // PowerPoint text runs expose bold as a switch, not a font weight.
 // Keep the installed family and carry the approved hierarchy across import.
 const bold=s.bold===true||(family==='Inter'&&s.weightedFontFamily?.weight>=600);
 const out={fontFace:family,fontSize:s.fontSize?.magnitude||12,bold,italic:s.italic??false,underline:s.underline??false,strike:s.strikethrough??false};
 const color=rgb(s.foregroundColor);
 if(color)out.color=color;
 if(s.link?.url)out.hyperlink={url:s.link.url};
 if(s.baselineOffset==='SUPERSCRIPT')out.superscript=true;
 if(s.baselineOffset==='SUBSCRIPT')out.subscript=true;
 return out;
}
// Explicit paragraph breaks avoid the file writer collapsing newline-only
// hyperlink runs. Leading blank paragraphs are meaningful in maintained cards.
export function nativeRichTextRuns(segments){
 const out=[];
 for(const segment of segments)for(const [i,part]of segment.text.replace(/\u000b/g,'\n').split('\n').entries()){
  if(i>0){const last=out.at(-1);if(last&&!last.options.breakLine)last.options.breakLine=true;
   else out.push({text:'',options:{fontFace:segment.options.fontFace,fontSize:segment.options.fontSize,breakLine:true}});}
  if(part)out.push({text:part,options:{...segment.options}});
 }
 return out;
}
export async function exportEditableNativeDeck(plan,{PptxGenJS,workflow='meeting_prep'}){
 if(typeof PptxGenJS!=='function')throw Error('Supply the existing local presentation runtime.');
 const scene=sceneFromPlan(plan,workflow),pptx=new PptxGenJS(),lang=plan.deckLocale||'en-US';pptx.defineLayout({name:'ISMA_REVIEWED',width:10,height:5.625});pptx.layout='ISMA_REVIEWED';pptx.title=plan.createPresentation.title;pptx.subject='Private editable draft';pptx.author='ISMA';pptx.theme={headFontFace:'Inter',bodyFontFace:'Inter'};pptx.defineSlideMaster({title:'ISMA_NEUTRAL_V3',objects:[]});
 const expected=[],stats={slides:0,textShapes:0,images:0,lines:0,shapes:0};
 for(const native of scene.slides){
  const slide=pptx.addSlide({masterName:'ISMA_NEUTRAL_V3'}),bg=rgb(native.background);if(bg)slide.background={color:bg};
  const texts=[],links=[];
  for(const n of native.nodes){
   const box=frame(n),asset=plan.assets.find(a=>a.objectId===n.id);
   if(n.kind==='image'){slide.addImage({path:asset.path,...box,objectName:n.id});stats.images++;continue;}
   if(n.kind==='line'){
    const t=n.transform,w=n.size.width.magnitude,h=n.size.height.magnitude,dx=w*t.scaleX+h*t.shearX,dy=w*t.shearY+h*t.scaleY;
    slide.addShape(pptx.ShapeType.line,{...box,w:Math.max(box.w,.00001),h:Math.max(box.h,.00001),flipV:dx*dy<0,line:{color:rgb(n.line?.lineFill)||'000000',width:n.line?.weight?.magnitude||1,transparency:Math.round((1-(n.line?.lineFill?.solidFill?.alpha??1))*100)},objectName:n.id});stats.lines++;continue;
   }
   const shape=n.shape||{},fill=shape.shapeBackgroundFill,outline=shape.outline,color=rgb(fill);
   const nativeFill={color:color||'FFFFFF',transparency:fill?.propertyState==='NOT_RENDERED'||!color?100:Math.round((1-(fill?.solidFill?.alpha??1))*100)};
   const nativeLine=outline?.propertyState==='NOT_RENDERED'||!rgb(outline?.outlineFill)?{color:'FFFFFF',transparency:100}:{color:rgb(outline.outlineFill),width:outline.weight?.magnitude||1,transparency:Math.round((1-(outline.outlineFill?.solidFill?.alpha??1))*100)};
   if(n.text){
    const styles=plan.requests.filter(r=>r.updateTextStyle?.objectId===n.id).map(r=>({...r.updateTextStyle,clearLink:r.updateTextStyle.fields.split(',').includes('link')&&!r.updateTextStyle.style.link}));
    const base={};for(const s of styles.filter(s=>s.textRange.type==='ALL'))merge(base,s.style,s.clearLink);
    const cuts=new Set([0,n.text.length]);for(const s of styles.filter(s=>s.textRange.type==='FIXED_RANGE')){cuts.add(Math.max(0,Math.min(n.text.length,s.textRange.startIndex||0)));cuts.add(Math.max(0,Math.min(n.text.length,s.textRange.endIndex)));}
    const offsets=[...cuts].sort((a,b)=>a-b),runs=[];
    for(let i=0;i<offsets.length-1;i++){if(offsets[i]===offsets[i+1])continue;const style={...base};for(const s of styles.filter(s=>s.textRange.type==='FIXED_RANGE'&&(s.textRange.startIndex||0)<=offsets[i]&&s.textRange.endIndex>=offsets[i+1]))merge(style,s.style,s.clearLink);const text=n.text.slice(offsets[i],offsets[i+1]).replace(/\u000b/g,'\n');if(style.link?.url)links.push(style.link.url);runs.push({text,options:{...runOptions(style),lang}});}
    const para=Object.assign({},...n.paragraphs.filter(s=>s.range.type==='ALL').map(s=>s.style));
    slide.addText(nativeRichTextRuns(runs),{...box,lang,fontFace:base.fontFamily||'Inter',fontSize:base.fontSize?.magnitude||12,margin:7.19843,align:({CENTER:'center',END:'right',JUSTIFIED:'justify'})[para.alignment]||'left',valign:({MIDDLE:'mid',BOTTOM:'bottom'})[shape.contentAlignment]||'top',fit:'none',lineSpacingMultiple:(para.lineSpacing||100)/100,paraSpaceBefore:para.spaceAbove?.magnitude||0,paraSpaceAfter:para.spaceBelow?.magnitude||0,fill:nativeFill,line:nativeLine,objectName:n.id,...(n.bullets?{bullet:{indent:12},hanging:3}:{})});
    texts.push(n.text.trimEnd());stats.textShapes++;
   }else{
    const kind=({TEXT_BOX:pptx.ShapeType.rect,RECTANGLE:pptx.ShapeType.rect,ROUND_RECTANGLE:pptx.ShapeType.roundRect,ELLIPSE:pptx.ShapeType.ellipse})[n.shapeType];
    if(!kind)throw Error('Unmapped source geometry in the reviewed deck.');
    slide.addShape(kind,{...box,fill:nativeFill,line:nativeLine,objectName:n.id,
      ...(n.cornerRadiusPt>0?{rectRadius:n.cornerRadiusPt/72}:{})});stats.shapes++;
   }
  }
  const note=plan.speakerNotes.find(x=>x.slideObjectId===native.id);slide.addNotes(note.text);
  expected.push({slide:expected.length+1,role:native.role,textShapes:texts.length,textHash:sha(texts.sort()),notesHash:sha(note.text.trimEnd()),imageCount:native.nodes.filter(n=>n.kind==='image').length,linkUrls:[...new Set(links)]});
  stats.slides++;
 }
 const bytes=Buffer.from(await pptx.write({outputType:'nodebuffer',compression:true}));
 return {data:bytes,stats,expected,contentDigest:plan.contentDigest,designDigest:plan.designDigest,bytes:bytes.length,fileSha256:sha(bytes)};
}
