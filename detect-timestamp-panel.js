const sharp=require('sharp');
const {readWords}=require('./editor');
// Locate a labelled timestamp panel without moving or erasing source text.
// Return null when the OCR geometry is insufficient for a safe placement.
async function detectPanel(bytes,side){
 const meta=await sharp(bytes).metadata(),W=meta.width,H=meta.height;
 if(!W||!H||meta.orientation&&meta.orientation!==1||W<500||H<350)return null;
 const width=Math.min(W,Math.max(570,Math.round(W*.52))),height=Math.min(H,Math.max(420,Math.round(H*.45)));
 const left=side==='right'?W-width:0,top=H-height;
 const crop=await sharp(bytes).extract({left,top,width,height}).png().toBuffer();
 const lines=await readWords(crop,'6');
 const labels=lines.filter(row=>/^(client|project|activity|site|lat|lng|date|time|utm|elevation|accuracy|note|rwhs)[:：]?$/i.test(row[0]?.text||''));
 const timestamp=labels.filter(row=>/^(date|time)[:：]?$/i.test(row[0].text)&&row.some(w=>/\d{1,2}[:./-]\d{1,2}/.test(w.text)));
 if(labels.length<3||!timestamp.length)return null;
 const related=labels.filter(row=>Math.abs(row[0].x-timestamp[0][0].x)<100);
 if(related.length<3)return null;
 const x=Math.max(0,Math.min(...related.map(r=>r[0].x))-5);
 const y=Math.min(...related.map(r=>r[0].y))-4;
 const right=Math.min(width,Math.max(...related.flat().map(w=>w.x+w.w))+5);
 const band=Math.round(Math.min(18,Math.max(12,Math.floor((right-x)/25)))*2.8);
 if(y<band||right-x<240||H-(top+y)<100)return null;
 // Do not place the label over other recognized writing.
 if(lines.flat().some(w=>w.x<right&&w.x+w.w>x&&w.y<y&&w.y+w.h>y-band))return null;
 return {left:left+x,top:top+y,width:right-x,height:H-top-y};
}
module.exports={detectPanel};
