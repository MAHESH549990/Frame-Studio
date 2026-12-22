// Choose only text that was read from the image. Never invent a heading.
function imageTitle(lines,height,filename){
 const rows=lines.map(words=>({
  text:words.map(w=>w.text).join(' ').trim(),
  y:Math.min(...words.map(w=>w.y)),
  h:Math.max(...words.map(w=>w.h)),
  confidence:words.reduce((s,w)=>s+(w.confidence||0),0)/words.length
 })).filter(r=>r.text&&r.confidence>=60&&/\p{L}/u.test(r.text));
 const explicit=rows.find(r=>/^(?:title|heading)\s*[:：=]\s*\S/i.test(r.text));
 if(explicit)return explicit.text.replace(/^(?:title|heading)\s*[:：=]\s*/i,'').slice(0,100);
 const candidates=rows.filter(r=>r.y<height*.45&&!/[:：=]/.test(r.text)&&r.text.length<=100&&r.text.length>=3);
 candidates.sort((a,b)=>b.h-a.h||b.confidence-a.confidence||a.y-b.y);
 if(candidates.length&&candidates[0].h>=Math.max(12,height*.018))return candidates[0].text;
 return String(filename||'Image').replace(/\.[^.]+$/,'').slice(0,100)||'Image';
}
module.exports={imageTitle};
