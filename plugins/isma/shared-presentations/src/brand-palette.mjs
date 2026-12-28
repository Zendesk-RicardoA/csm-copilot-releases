import {readFileSync} from 'node:fs';
export const brandTokens=JSON.parse(readFileSync(new URL('../designs/brand-tokens.json',import.meta.url)));
const colours=brandTokens.colors;
const replacements={
 '17392b':'primary.fern','0e2f20':'primary.fern','193a2a':'primary.fern','12291c':'primary.fern','0f2c22':'primary.fern','172219':'primary.fern','2d4330':'primary.fern',
 '46764f':'matcha.500','487c4d':'matcha.500','4d7c5a':'matcha.500','487c5a':'matcha.500','5d8e70':'matcha.500','487a53':'matcha.500','3d784d':'matcha.500',
 '315443':'secondary.shamrock','40534a':'secondary.shamrock','526258':'sesame.600','65736b':'sesame.600',
 'd7f567':'primary.matcha','c7f552':'primary.matcha','def991':'primary.matcha',
 'e4ede5':'primary.sesame','dde8de':'primary.sesame','eff5e6':'primary.sesame','e1e7e1':'primary.sesame','e8ece8':'primary.sesame','d9e2da':'primary.sesame','d8e0db':'primary.sesame',
 '9bbeaa':'secondary.cactus','c8d3cc':'secondary.cactus',
 '1c1600':'primary.licorice','16140c':'primary.licorice','f5f2f2':'primary.sesame','f3f4f0':'primary.sesame','f2f5f0':'primary.sesame','f1f2ee':'primary.sesame','f5f6f2':'primary.sesame','f4f4f1':'primary.sesame','f9fbfd':'primary.coconut'
};
const hex=c=>['red','green','blue'].map(k=>Math.round((c[k]||0)*255).toString(16).padStart(2,'0')).join('');
function walk(value){
 if(!value||typeof value!=='object')return;
 if(value.rgbColor){const token=replacements[hex(value.rgbColor)];if(token){
  const colour=token.split('.').reduce((o,k)=>o[k],colours).slice(1);
  value.rgbColor=Object.fromEntries(['red','green','blue'].map((k,i)=>[k,parseInt(colour.slice(i*2,i*2+2),16)/255]));
 }}
 Object.values(value).forEach(walk);
}
export function applyReviewedBrandPalette(capture){
 const design=structuredClone(capture);
 // Maintained source slides are immutable copies, with their original palette.
 for(const slide of design.slides)if(!slide.maintainedSource)walk(slide);
 return design;
}
