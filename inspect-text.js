const sharp = require('sharp');
const {readWords, recognize} = require('./editor');

// Inspect is a transcription, independent of the editor's word coordinates.
// Keep complete readings from a single pass instead of stitching guesses.
const field = /^(utm|latitude|longitude|elevation|accuracy|time|note|client|project|activity|site|lat|lng|lon|acc|date|address|altitude|rwhs\s+no|shaft\s+no)\s*[:：.;]\s*(.+)$/i;
const coords = /^\d{4,8}\s*mE\s+\d{5,9}\s*mN$/i;
const clock = /\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/;
const day = /\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\b/;
const join = row => row.map(w=>w.text).join(' ').trim();
const confidence = row => row.reduce((n,w)=>n+w.confidence,0)/row.length;
function panelRows(passes) {
  const best = new Map();
  for(const rows of passes) for(const words of rows) {
    const row=words.slice();
    while(row.length && (row.at(-1).confidence<30 || /^[~*|]+$/.test(row.at(-1).text))) row.pop();
    if(!row.length || confidence(row)<55) continue;
    let text=join(row);
    const match=text.match(field);
    if(!match && !coords.test(text)) continue;
    const key=match ? match[1].toLowerCase() : 'coords';
    const value=match?.[2] || text;
    if(!/[\p{L}\p{N}]/u.test(value)) continue;
    if(key==='utm' && !/^\d{1,2}\s*[A-Z]$/i.test(value)) continue;
    if(/^(lat|lng|lon|latitude|longitude|acc|accuracy|altitude|elevation)$/.test(key) && !/\d/.test(value)) continue;
    // A period between clock digits is a frequent punctuation misread.
    // Only format it in an explicitly labelled date/time line.
    if(key==='time'||key==='date') {
      if(key==='time'||day.test(value)) text=text.replace(/(\s)([01]?\d|2[0-3])\.([0-5]\d)$/,'$1$2:$3');
      if(key==='time'&&!clock.test(text) || key==='date'&&!day.test(text)) continue;
      if(day.test(text)&&!clock.test(text)&&!day.test(text.trim().split(/\s+/).at(-1))) continue;
    }
    if(match) text=text.replace(/^([^:：;.]+)[:：;.]/,'$1:');
    const score=confidence(row)+(clock.test(text)?10:0)+(key==='note'?Math.min(12,row.length*2):0);
    if(!best.has(key)||best.get(key).score<score) best.set(key,{score,text,x:row[0].x,y:row[0].y,h:row[0].h});
  }
  const found=[...best.values()].sort((a,b)=>a.y-b.y);
  // A panel has several labels sharing a left edge. Isolated hits in grass,
  // clouds and other textures are not a panel.
  const aligned=found.filter(a=>found.filter(b=>Math.abs(a.x-b.x)<Math.max(12,1.5*a.h)).length>=3);
  return aligned.map(r=>r.text);
}
function clearLines(lines) {
  return lines.filter(row=>{
    if(!row.length || confidence(row)<75 || row.some(w=>w.confidence<40)) return false;
    const text=join(row), letters=text.match(/[\p{L}\p{N}]/gu)?.length||0;
    return letters>=3 && letters>=text.replace(/\s/g,'').length*.55 &&
      (row.length>1 || confidence(row)>=86);
  });
}
function distinct(strings) {
  const seen=new Set();
  return strings.filter(s=>{
    const key=s.trim().toLowerCase().replace(/\s+/g,' ');
    if(!key||seen.has(key)) return false;
    seen.add(key);return true;
  });
}
async function inspectText(bytes,deep=false) {
  const {width:W,height:H}=await sharp(bytes).metadata();
  const panels=[];
  if(W>=480 && H>=240) {
    for(const right of [false,true]) {
      const width=Math.round(W*(right ? .39 : .38)),height=Math.round(H*.30);
      const scale=Math.min(right?2:2.8,1600/width,1200/height);
      const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale*(right?1:.79)));
      const base=sharp(bytes).extract({left:right?W-width:0,top:H-height,width,height})
        .resize(w,h,{fit:'fill'}).removeAlpha().greyscale();
      const passes=[];
      for(const cut of right?[227,206]:[110,100]) {
        const input=base.clone().threshold(cut);
        if(right)input.negate();
        passes.push(await readWords(await input.png().toBuffer()));
        if(!deep && panelRows(passes).length>=(right?8:6))break;
        if(!deep && !passes[0].some(row=>field.test(join(row))))break;
      }
      panels.push(...panelRows(passes));
    }
  }
  if(panels.length)return distinct(panels);
  const rows=deep?await recognize(bytes,true):await readWords(bytes);
  return distinct(clearLines(rows).map(join));
}
module.exports={inspectText,panelRows,clearLines};
