import {applyReviewedBrandPalette} from './brand-palette.mjs';
import {readFileSync} from 'node:fs';
import {PrototypeError} from './fixtures.mjs';
import {digest} from './review.mjs';
import Native from './native-contract-runtime.mjs';
import {applyPresentationQuality,workflowWalkthroughLayout} from './presentation-quality.mjs';
export const APPROVED_DESIGN_VERSION='approved-native-library-2026-11-23-v3';
export const APPROVED_SOURCE_VERSION='invented-native-research-2026-11-09-v2';
// The approved master uses standard rounded cards plus distinct capsule badges.
// Capture the original corner before content-fit adjustments resize the frame.
const capsuleKeys=new Set(['s01_slide_3','s09_slide_10','s09_slide_15','s09_slide_20','s09_slide_25',
  's10_slide_2','s13_slide_2','s15_slide_2','s18_slide_2',
  's20_slide_6','s20_slide_9','s20_slide_12','s20_slide_15']);
function preserveMeetingCorners(capture) {
  for(const slide of capture.slides)for(const node of slide.nodes){
    if(slide.maintainedSource||node.shapeType!=='ROUND_RECTANGLE')continue;
    if(capsuleKeys.has(node.key))node.cornerStyle='capsule';
    else node.cornerRadiusPt=Math.min(node.size.width.magnitude*Math.abs(node.transform.scaleX),
      node.size.height.magnitude*Math.abs(node.transform.scaleY))/6;
  }
  return capture;
}
export function readApprovedDesign(workflow) {
  const kind=workflow==='meeting_prep'?'meeting':workflow==='renewal_brief'?'renewal':null;
  if(!kind)throw new PrototypeError('WORKFLOW_UNSUPPORTED','Choose meeting preparation or a renewal conversation.');
  const capture=JSON.parse(readFileSync(new URL('../designs/'+kind+'.json',import.meta.url)));
  const design=applyPresentationQuality(normalizeApprovedSourceLayout(applyReviewedBrandPalette(kind==='meeting'?preserveMeetingCorners(capture):capture)));
  const defaults=JSON.parse(readFileSync(new URL('../designs/'+kind+'-invented-copy.json',import.meta.url)));
  if(kind==='meeting')defaults.cover.cover_subtitle='Support priorities and next steps';
  const artwork=JSON.parse(readFileSync(new URL('../designs/'+kind+'-assets/manifest.json',import.meta.url)));
  const supportingSlides=kind==='meeting'
    ?[workflowWalkthroughLayout(design.slides.find(slide=>slide.role==='investigation_focus'))]:[];
  const designDigest=digest(supportingSlides.length?{design,artwork,supportingSlides}:{design,artwork});
  return {kind,design,defaults,artwork,supportingSlides,designDigest};
}

const boxOf=node=>{
  const t=node?.transform,w=node?.size?.width,h=node?.size?.height;
  if(!t||w?.unit!=='PT'||h?.unit!=='PT'||t.shearX||t.shearY||!(t.scaleX>0&&t.scaleY>0))return null;
  return {leftPt:t.translateX,topPt:t.translateY,widthPt:w.magnitude*t.scaleX,heightPt:h.magnitude*t.scaleY};
};
/** Reuse the approved renderer's investigation-left-area-v1 source bounds. */
export function normalizeApprovedSourceLayout(capture){
  const design=structuredClone(capture),slide=design.slides.find(s=>s.role==='investigation_focus');
  if(!slide)return design;
  const fail=()=>{throw new PrototypeError('INVESTIGATION_LAYOUT_REVIEW_REQUIRED','The investigation focus needs its unique captured card and action bounds.',422);};
  const field=name=>{const matches=slide.nodes.filter(n=>n.field===name);if(matches.length!==1)fail();return matches[0];};
  const focus=field('investigation_focus'),body=field('investigation_body'),scope=field('investigation_scope');
  const original=boxOf(focus),action=boxOf(body),explanation=boxOf(scope);
  if(!original||!action||!explanation||focus.shapeProperties?.shapeBackgroundFill?.propertyState!=='NOT_RENDERED')fail();
  const panels=slide.nodes.filter(n=>{
    if(n.field||n.text?.plain?.trim()||!n.shapeProperties?.shapeBackgroundFill?.solidFill)return false;
    const p=boxOf(n);return p&&original.leftPt>=p.leftPt&&original.topPt>=p.topPt&&original.leftPt<p.leftPt+p.widthPt&&original.topPt<p.topPt+p.heightPt
      &&action.leftPt>=p.leftPt&&action.topPt>=p.topPt&&action.leftPt+action.widthPt<=p.leftPt+p.widthPt&&action.topPt+action.heightPt<=p.topPt+p.heightPt
      &&p.leftPt+p.widthPt<=explanation.leftPt;
  });
  if(panels.length!==1)fail();
  const area={contract:'investigation-left-area-v1',leftPt:original.leftPt,topPt:original.topPt,
    widthPt:Math.min(original.widthPt,action.widthPt),heightPt:Math.min(original.heightPt,action.topPt-8-original.topPt),
    sourceWidthPt:original.widthPt,sourceHeightPt:original.heightPt,maxBottomPt:action.topPt-8,
    pageWidthPt:design.sizePoints.width,pageHeightPt:design.sizePoints.height,panel:boxOf(panels[0]),body:action,textInsetPt:8};
  if(Native.investigationAreaIssue(area,{widthPt:area.widthPt,heightPt:area.heightPt}))fail();
  focus.transform={...focus.transform,scaleX:area.widthPt/focus.size.width.magnitude,scaleY:area.heightPt/focus.size.height.magnitude,translateX:area.leftPt,translateY:area.topPt};
  focus.text.insets={left:8,right:8,top:8,bottom:8};focus.nativeLayout=area;
  return design;
}
