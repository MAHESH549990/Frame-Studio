const sharp = require('sharp');
const { createWorker } = require('tesseract.js');
const path = require('node:path');
const fs = require('node:fs');
let workerPromise;
let chain = Promise.resolve();
const norm = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const {matchType}=require('./typography');
function readWords(buffer,mode='11') {
  const job = chain.then(async () => {
    if (!workerPromise) {
      const langPath = path.join(process.env.DATA_DIR || path.join(__dirname,'data'),'ocr');
      fs.mkdirSync(langPath,{recursive:true});
      for (const l of ['eng','hin']) {
        const src = path.join(path.dirname(require.resolve('@tesseract.js-data/' + l + '/package.json')), '4.0.0_best_int', l + '.traineddata.gz');
        const dest=path.join(langPath,l+'.traineddata.gz');
        if(!fs.existsSync(dest))fs.copyFileSync(src,dest);
      }
      workerPromise = createWorker('eng+hin', 1, {
        langPath, cacheMethod: 'none', errorHandler: e => console.error('OCR:',String(e).slice(0,200))
      }).then(async w => { await w.setParameters({tessedit_pageseg_mode:'11'}); return w; })
        .catch(e => { workerPromise = null; throw e; });
    }
    const worker = await workerPromise;
    await worker.setParameters({tessedit_pageseg_mode:mode});
    const {data} = await worker.recognize(buffer, {}, {tsv:true});
    const lines = new Map();
    for (const row of (data.tsv || '').split('\n').slice(1)) {
      const a = row.split('\t');
      if (a.length < 12 || a[0] !== '5' || !a[11].trim() || Number(a[10]) < 0) continue;
      const key = a.slice(1,5).join(':');
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({text:a.slice(11).join('\t').trim(), x:+a[6], y:+a[7], w:+a[8], h:+a[9], confidence:+a[10]});
    }
    return [...lines.values()];
  });
  chain = job.catch(() => {});
  return job;
}
const dateRE=/^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})$/;
const clockRE=/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
// Combine passes by position. Equal text elsewhere is a separate editable word.
function mergeScan(lines,extra){
  const end=w=>w.x+w.w;
  const overlaps=(a,b)=>Math.min(end(a),end(b))-Math.max(a.x,b.x)>.45*Math.min(a.w,b.w)
    &&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>.45*Math.min(a.h,b.h);
  for(const line of extra){
    if(!line.some(w=>w.confidence>=45&&/[\p{L}\p{N}]/u.test(w.text)))continue;
    const matched=lines.filter(old=>old.some(a=>line.some(b=>overlaps(a,b))));
    if(!matched.length){lines.push(line);continue;}
    for(const b of line){
      const hits=matched.flat().filter(a=>overlaps(a,b));
      if(hits.length){
        const a=hits[0];
        // Two independent passes disagree at the same location. Keep the
        // original location and require review instead of guessing a value.
        if(hits.length===1&&line.filter(w=>overlaps(w,a)).length===1
          &&a.confidence>=50&&b.confidence>=50
          &&norm(a.text)!==norm(b.text)){
          a.uncertain=true;
          a.alternatives=[...new Set([...(a.alternatives||[]),a.text,b.text])];
          if(b.confidence>a.confidence+5&&b.w>=a.w*.65)
            Object.assign(a,{...b,uncertain:true,alternatives:a.alternatives});
          continue;
        }
        if(hits.length===1&&line.filter(w=>overlaps(w,a)).length===1
          &&b.confidence>a.confidence+5&&b.confidence>=55&&b.w>=a.w*.65
          &&!((dateRE.test(a.text)||clockRE.test(a.text))&&a.confidence>=75))Object.assign(a,b);
      }else if(b.confidence>=45&&/[\p{L}\p{N}]/u.test(b.text)){
        const distance=row=>Math.min(...row.map(w=>Math.abs(w.x+w.w/2-b.x-b.w/2)));
        const target=matched.reduce((a,c)=>distance(a)<distance(c)?a:c);
        target.push(b);
        target.sort((a,c)=>a.x-c.x);
      }
    }
  }
  return lines;
}
async function recognize(buffer,deep=false){
  const lines=await readWords(buffer);
  const {width:W,height:H}=await sharp(buffer).metadata();
  async function pass(rect,scale,mode,threshold=false){
    const {left,top,width,height}=rect;
    const factor=Math.min(scale,Math.sqrt(3200000/(width*height)),4000/Math.max(width,height));
    const w=Math.max(1,Math.round(width*factor)),h=Math.max(1,Math.round(height*factor));
    const pipeline=sharp(buffer).extract(rect).resize(w,h,{fit:'fill'}).removeAlpha().greyscale();
    let input;
    if(threshold==='local'){
      // Compare against the local background so a dark header cannot hide pale captions.
      const gray=await pipeline.raw().toBuffer();
      const raw={width:w,height:h,channels:1};
      const avg=await sharp(gray,{raw}).blur(7).greyscale().raw().toBuffer();
      for(let i=0;i<gray.length;i++)gray[i]=Math.max(0,Math.min(255,255+5*(gray[i]-avg[i])));
      input=await sharp(gray,{raw}).greyscale().png().toBuffer();
    }else{
      if(threshold)pipeline.threshold(105);else pipeline.normalise().sharpen({sigma:1});
      input=await pipeline.png().toBuffer();
    }
    const rows=await readWords(input,mode);
    const translated=rows.map(row=>row.map(word=>({...word,
      x:left+Math.round(word.x*width/w),y:top+Math.round(word.y*height/h),
      w:Math.max(1,Math.round(word.w*width/w)),h:Math.max(1,Math.round(word.h*height/h))
    })));
    // Ignore isolated noise in the high-contrast corner crop.
    const candidates=threshold===true?translated.filter(row=>
      row.some(w=>dateRE.test(w.text)||clockRE.test(w.text)||/^(?:utm|time|accuracy|note|site|elevation|date):/i.test(w.text))
      ||row.some(w=>w.confidence>=75&&w.text.length>=3)):translated;
    mergeScan(lines,candidates);
  }
  // Recover small captions even when a large title or date was already readable.
  await pass({left:0,top:0,width:W,height:H},2,'3');
  if(W>=480&&H>=240){
    const width=Math.min(Math.round(W*.32),1100),height=Math.min(Math.round(H*.30),600);
    await pass({left:0,top:H-height,width,height},3,'11',true);
  }
  if(deep){
    // Overlapping bands keep words at the center seam intact.
    const height=Math.ceil(H*.57);
    for(const top of new Set([0,H-height])){
      await pass({left:0,top,width:W,height},4,'11','local');
    }
  }
  return lines.sort((a,b)=>a[0].y-b[0].y||a[0].x-b[0].x);
}
function dateValid(text){
  const [a,b,c]=text.split(/[-./]/).map(Number);
  const valid=(y,m,d)=>m>=1&&m<=12&&d>=1&&d<=new Date(Date.UTC(y,m,0)).getUTCDate();
  return a>999?valid(a,b,c):valid(c,a,b)||valid(c,b,a);
}
function fieldChange(p,lines){
  if(/(?:don't|do not|never|mat karo|मत बदलो)/i.test(p))throw Error('Please give one positive replacement instruction.');
  const isDate=/\bdate\b|तारीख|दिनांक/i.test(p);
  const isTime=/\btime\b|समय/i.test(p);
  const isNote=/\bnote\b|नोट/i.test(p);
  if(!isDate&&!isTime&&!isNote)return;
  const dates=p.match(/\b(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})\b/g)||[];
  const times=p.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g)||[];
  if(dates.length&&times.length)throw Error('Change one field at a time. Give just the new date or just the new time.');
  if(isNote&&!dates.length&&!times.length){
    const m=p.match(/^(?:please\s+)?(?:(?:change|update|replace|set)\s+(?:the\s+)?)?(?:note|नोट)\s+(?:to|with|ko|को)\s+(.+?)(?:\s+(?:kar do|kardo|कर दो))?$/i);
    if(!m)return;
    const notes=lines.filter(l=>/^note:$/i.test(l[0].text)&&l.length>1);
    if(notes.length!==1)throw Error('Could not identify a unique Note field.');
    const words=notes[0].slice(1),to=m[1].replace(/^["“]|["”]$/g,'').trim();
    if(!to||to.length>150)throw Error('Enter a note up to 150 characters.');
    return {words,from:words.map(w=>w.text).join(' '),to};
  }
  if(isDate&&!dates.length&&!times.length)throw Error('Give the new date, for example “Change date to 07-27-2024”.');
  const date=isDate&&dates.length>0;
  if(!date&&!isTime)return;
  const values=date?dates:times,pattern=date?dateRE:clockRE;
  const to=values.at(-1);
  if(!to||values.length>2||!pattern.test(to)||(date&&!dateValid(to)))throw Error('Use a valid numeric date or 24-hour time.');
  const matches=lines.flat().filter(w=>pattern.test(w.text.replace(/[,،]$/,''))&&(values.length===1||values[0]===w.text.replace(/[,،]$/,'')));
  if(matches.length!==1)throw Error(matches.length?'Several matches found. Include the old and new values.':'Could not locate the requested field. No changes saved.');
  const from=matches[0].text.replace(/[,،]$/,'');
  if(from===to)throw Error('That value is already shown. Specify a new value.');
  return {words:matches,from,to};
}
function readFields(lines){
  const fields=[];
  for(const line of lines){
    const split=line.findIndex(w=>/[:：=]$/.test(w.text));
    if(split<0||split===line.length-1)continue;
    const label=line.slice(0,split+1).map(w=>w.text).join(' ').slice(0,-1).trim();
    if(!label||!/\p{L}/u.test(label))continue;
    const words=line.slice(split+1);
    if(words.some(w=>/[:：=]$/.test(w.text)))continue;
    fields.push({label,words});
  }
  return fields;
}
function labelChange(p,lines){
  const clean=p.replace(/^(?:please\s+)?(?:(?:change|set|replace|update|edit|make)\s+)?(?:the\s+)?/i,'')
    .replace(/\s+(?:kar do|kardo|kar dena|कर दो|कर दें|में बदलें)[.!]?$/i,'');
  const m=clean.match(/^(.+?)(?:\s+(?:to|with|into|ko|को|is)\s+|\s*(?:->|→|=|:)\s*)(.+)$/i);
  if(!m||/^[“"']/.test(m[1]))return;
  const key=norm(m[1]).replace(/\s+(?:value|number)$/,'');
  const fields=readFields(lines);
  let matches=fields.filter(f=>norm(f.label)===key);

  const aliases={address:['site','location','site name'],location:['site','address'],site:['location','address'],accuracy:['acc'],latitude:['lat'],longitude:['lng','lon']};
  if(!matches.length&&Object.hasOwn(aliases,key))matches=fields.filter(f=>aliases[key].includes(norm(f.label)));
  if(!matches.length&&['udm','utm zone','zone'].includes(key))matches=fields.filter(f=>norm(f.label)==='utm');
  if(!matches.length)return;
  if(matches.length>1)throw Error('Several fields match this label. Select the full line you want to edit.');
  const {label}=matches[0];
  let {words}=matches[0];
  if(/^(time|date)$/i.test(label))return;
  let to=m[2].trim().replace(/^["“](.*)["”]$/,'$1');
  if(!to||to.length>150)throw Error('Give one new value up to 150 characters.');
  if(/^(utm|udm)$/i.test(label)){
    const current=words.map(w=>w.text).join('').match(/^(\d{1,2})([A-Z]?)$/i);
    const zone=to.match(/^(\d{1,2})\s*([A-Z]?)$/i);
    if(!current||!zone||+zone[1]<1||+zone[1]>60)throw Error('Use a zone from 1 to 60 with an optional letter, such as 45R.');
    to=zone[1]+(zone[2]||current[2]).toUpperCase();
  }else if(/^(elevation|accuracy|acc)$/i.test(label)&&/^-?\d+(?:\.\d+)?$/.test(to)){
    const number=words[0].text.match(/^-?\d+(?:\.\d+)?(.*)$/);
    if(!number)throw Error('Could not read this measurement.');
    // Some OCR engines render the plus-minus symbol as a plain plus.
    to+=number[1].replace(/^\+(?=\d)/,'±');
    words=words.slice(0,1);
  }
  const from=words.map(w=>w.text).join(' ');
  if(from===to)throw Error('That value is already shown.');
  return {words,from,to};
}
function parsePrompt(prompt, lines) {
  const clean = s => s.trim().replace(/^[“”"'‘’]+|[“”"'‘’]+$/g,'').trim();
  const p = prompt.trim();
  if(/(?:don't|do not|never|mat karo|मत बदलो)/i.test(p))throw Error('Please give one positive replacement instruction.');
  const field=labelChange(p,lines)||fieldChange(p,lines);
  if(field)return field;
  let m = p.match(/^(?:please\s+)?(?:change|replace|update|rename|edit)\s+(?:the text\s+)?["“](.+?)["”]\s+(?:with|to|into)\s+["“](.+?)["”][.!]?$/i)
       || p.match(/^(.+?)\s+ko\s+(.+?)\s+(?:kar do|kardo|mein badal do)[.!]?$/i)
       || p.match(/(?:replace|बदलें|बदलकर)\s+(.+?)\s+(?:with|to|into)\s+(.+?)[.!]?$/i)
       || p.match(/(?:change|rename|update|edit)\s+(.+?)\s+(?:to|into|with)\s+(.+?)[.!]?$/i);
  if (!m) m=p.match(/^(.+?)\s+को\s+(.+?)\s+(?:कर दो|कर दें|करें|में बदलें)[.!]?$/i);
  if (!m) m=p.match(/^(?:please\s+)?(?:set\s+)?(.+?)\s+(?:to|→|->|=)\s+(.+)$/i);
  if (!m) throw new Error('Select a detected field or give its name and new value, like “UTM to 45”.');
  let from = clean(m[1]), to = clean(m[2]);
  if (!/^[“"]/.test(m[1]) && /^(the )?(headline|title|heading|main title)$/i.test(from)) {
    if (!lines.length) throw new Error('No readable text was detected.');
    const largest=lines.reduce((a,b)=>Math.max(...a.map(w=>w.h))>=Math.max(...b.map(w=>w.h))?a:b);
    from = largest.map(w => w.text).join(' ');
  }
  if (!from || !to || to.length > 150 || from === to) throw new Error('Provide different original and replacement text, up to 150 characters.');
  const matches = [];
  for (const words of lines) for (let i=0;i<words.length;i++) for (let j=i;j<words.length;j++) {
    const phrase = words.slice(i,j+1).map(w=>w.text).join(' ');
    if (norm(phrase) === norm(from)) matches.push(words.slice(i,j+1));
  }
  if (matches.length !== 1) throw new Error(matches.length ? 'That text occurs more than once. Specify a longer unique phrase.' : 'Original text was not found. Check the wording against the image.');
  return {from:matches[0].map(w=>w.text).join(" "),to,words:matches[0]};
}
async function editImage(buffer, prompt, detected, reference) {
  const base = await sharp(buffer, {limitInputPixels:20000000}).rotate().ensureAlpha().png().toBuffer();
  const lines = detected || await recognize(base);

  const parts=require('./instructions')(prompt,readFields(lines).map(f=>f.label));
  if(!parts.length||parts.length>12)throw Error('Enter 1–12 changes, one per line.');
  const used=new Set(),boxes=[],oldValues=[],newValues=[];
  const {data,info}=await sharp(base).raw().toBuffer({resolveWithObject:true});
  for(const part of parts){
    try{
      const plan=parsePrompt(part,lines);
      if(plan.words.some(w=>w.uncertain||(Number.isFinite(w.confidence)&&w.confidence<45)))
        throw Error('Text detection is uncertain in the selected area. Review the text before editing.');
      for(const w of plan.words){
        if(used.has(w))throw Error('The same field was requested twice.');
        used.add(w);
      }
      boxes.push(await paint(data,info,plan,reference));
      oldValues.push(plan.from);newValues.push(plan.to);
    }catch(err){
      const labels=readFields(lines).map(f=>f.label);
      if(lines.flat().some(w=>clockRE.test(w.text)))labels.push('Time');
      if(lines.flat().some(w=>dateRE.test(w.text.replace(/,$/,''))))labels.push('Date');
      throw Error('Could not apply “'+part+'”. '+err.message.replace(' No changes saved.','')+
        (labels.length?' Detected fields include '+[...new Set(labels)].join(', ')+'.':'')+' No changes saved.');
    }
  }
  const output=await sharp(data,{raw:info}).png().toBuffer();
  return {buffer:output,from:oldValues.join(' · '),to:newValues.join(' · '),box:boxes[0],boxes};
}
async function paint(data,info,{from,to,words},reference){
  if(dateRE.test(from)&&(!dateRE.test(to)||!dateValid(to)))throw Error('Enter a valid numeric date.');
  if(clockRE.test(from)&&!clockRE.test(to))throw Error('Enter a valid 24-hour time.');

  const suffix=words[0].text.slice(from.length);
  if((dateRE.test(from)||clockRE.test(from))&&/^[,،]$/.test(suffix))to+=suffix;
  const W=info.width,H=info.height,C=info.channels;
  const x=Math.max(1, Math.min(...words.map(w=>w.x))-2), y=Math.max(1,Math.min(...words.map(w=>w.y))-2);
  const r=Math.min(W-2,Math.max(...words.map(w=>w.x+w.w))+2), b=Math.min(H-2,Math.max(...words.map(w=>w.y+w.h))+2);
  const bw=r-x+1,bh=b-y+1;
  if (bw<3 || bh<3) throw new Error('Text region is too small.');
  const original=Buffer.from(data);
  const idx=(xx,yy,c)=>(yy*W+xx)*C+c;

  // Estimate local background from four boundaries. Select the ink by
  // color distance, which also works on light lettering and colored paper.
  const counts=new Uint32Array(512), sums=new Float64Array(512*3);
  const delta=new Uint16Array(bw*bh);
  for(let yy=y;yy<=b;yy++) for(let xx=x;xx<=r;xx++) {
    const k=idx(xx,yy,0),u=(xx-x+1)/(bw+1),v=(yy-y+1)/(bh+1);
    let d=0;
    for(let c=0;c<C;c++){
      const horizontal=(1-u)*original[idx(x-1,yy,c)]+u*original[idx(r+1,yy,c)];
      const vertical=(1-v)*original[idx(xx,y-1,c)]+v*original[idx(xx,b+1,c)];
      const weight=bh/(bw+bh);
      data[k+c]=Math.round(weight*horizontal+(1-weight)*vertical);
      d+=(original[k+c]-data[k+c])**2;
    }
    const bin=Math.round(Math.sqrt(d));
    delta[(yy-y)*bw+xx-x]=bin;
    counts[bin]++;
    for(let c=0;c<3;c++)sums[bin*3+c]+=original[k+c];
    if(bin<10)for(let c=0;c<C;c++)data[k+c]=original[k+c];
  }
  let count=0, cutoff=511;
  const rgb=[0,0,0];
  for(;cutoff>0 && count<bw*bh*.07;cutoff--){
    count+=counts[cutoff];
    for(let c=0;c<3;c++)rgb[c]+=sums[cutoff*3+c];
  }
  if(!count||cutoff<10)throw Error('Insufficient contrast to replace this text safely.');
  for(let c=0;c<3;c++)rgb[c]=Math.round(rgb[c]/count);
  let source=words,measure=delta;
  // Use the uploaded glyphs when their bounds align with this version.
  // Only read from the original. The current version owns the background.
  if(reference){
    const aligned=reference.lines.flat().filter(w=>
      w.x+w.w/2>x && w.x+w.w/2<r && w.y+w.h/2>y && w.y+w.h/2<b);
    if(aligned.length && Math.abs(Math.min(...aligned.map(w=>w.x))-x-2)<=2 &&
       Math.abs(Math.max(...aligned.map(w=>w.x+w.w))-r+2)<=3 &&
       Math.abs(Math.min(...aligned.map(w=>w.y))-y-2)<=2 &&
       Math.abs(Math.max(...aligned.map(w=>w.y+w.h))-b+2)<=2){
      const crop=await sharp(reference.buffer).extract({left:x,top:y,width:bw,height:bh}).ensureAlpha().raw().toBuffer();
      measure=new Uint16Array(bw*bh);
      for(let i=0;i<measure.length;i++){
        const k=idx(x+i%bw,y+Math.floor(i/bw),0);
        let d=0;
        for(let c=0;c<C;c++)d+=(crop[4*i+c]-data[k+c])**2;
        measure[i]=Math.round(Math.sqrt(d));
      }
      source=aligned;
    }
  }
  const lettering=await matchType({text:source.map(w=>w.text).join(' '),to,delta:measure,cutoff,bw,bh,rgb});
  // Composite only the crop to avoid premultiplying transparent pixels elsewhere.
  const patch=await sharp(data,{raw:{width:W,height:H,channels:C}})
    .extract({left:x,top:y,width:bw,height:bh}).composite([lettering]).raw().toBuffer();
  for(let i=0;i<bh;i++)patch.copy(data,idx(x,y+i,0),i*bw*C,(i+1)*bw*C);
  return {x,y,width:bw,height:bh};
}
async function closeOcr(){if(workerPromise){const w=await workerPromise;await w.terminate();workerPromise=null;}}
module.exports={readWords,mergeScan,recognize,parsePrompt,editImage,closeOcr,readFields};
