const AdmZip=require('adm-zip');
const sharp=require('sharp');
const exifr=require('exifr');
const {readWords}=require('./editor');
const crypto=require('node:crypto');
const multer=require('multer');
const path=require('node:path');
const STAGES=['pre','desilting','cleaning','remove_sand','remove_geotextile','remove_grit','remove_boulders','fill_boulders','fill_grit','fill_geotextile','fill_sand','recharge_test','post','other'];
const ORDER=STAGES.slice(0,-1);
const RANGES=Object.fromEntries(require('./planner').MEDIA.map(([stage,min,max])=>[stage,[min,max]]));
function inferStage(file){
 const parts=file.replaceAll('\\','/').split('/');
 const folder=parts.findIndex(s=>s.toLowerCase()==='activities');
 if(folder>=0&&folder+2<parts.length){
  const fromFolder=inferStage(parts[folder+1]);
  if(fromFolder)return fromFolder;
 }
 const name=file.split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9]+/g,' ');
 if(/\bpre (survey|service)\b/.test(name))return 'pre';
 if(/\bpost (survey|service)\b/.test(name))return 'post';
 if(/\bdesilt(ing)?\b/.test(name))return 'desilting';
 if(/\brecharge test(ing)?\b/.test(name))return 'recharge_test';
 if(/\b(survey|test|sampling)\b/.test(name))return '';
 if(/\bclean(ing)?\b/.test(name))return 'cleaning';
 const material=/\bsand\b/.test(name)?'sand':/\b(grit|gravel)\b/.test(name)?'grit':/\b(geo ?textile)\b/.test(name)?'geotextile':/\bboulders?\b/.test(name)?'boulders':'';
 if(!material)return '';
 if(/\b(removal|remove|removing)\b/.test(name))return 'remove_'+material;
 if(/\b(pouring|pour|filling|fill)\b/.test(name))return 'fill_'+material;
 return '';
}
function parseStamp(lines){
 const text=lines.map(line=>line.map(w=>w.text).join(' ')).join('\n');
 const cleaned=text.replace(/(?<=\d)\s*([:./-])\s*(?=\d)/g,'$1').replace(/(\d{4}-\d{2}-\d{2})T(?=\d{2}:)/g,'$1 ');
 const date=cleaned.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/)||cleaned.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
 const clock=cleaned.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\s*(AM|PM)?\b/i);
 let stamp='';
 if(date&&clock){
  const year=date[1].length===4?date[1]:date[3];let month=date[2],day=date[1].length===4?date[3]:date[1];
  if(date[1].length!==4&&Number(date[2])>12&&Number(date[1])<=12){month=date[1];day=date[2];}
  let hour=Number(clock[1]);if(clock[4]){if(hour<1||hour>12)return {text,stamp:''};hour=hour%12+(clock[4].toUpperCase()==='PM'?12:0);}
  const iso=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0')+'T'+String(hour).padStart(2,'0')+':'+clock[2]+':'+(clock[3]||'00');
  if(Number.isFinite(Date.parse(iso))&&new Date(iso).getMonth()+1===Number(month))stamp=iso;
 }
 return {text:text.slice(0,3000),stamp};
}
async function readStamp(bytes){
 try{
  // Site cameras usually put their stamp along an edge. Read both edges in
  // one pass, preserving more pixels for small lettering.
  const image=await sharp(bytes,{limitInputPixels:20000000}).rotate().resize({width:2000,height:2000,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  const {width,height}=await sharp(image).metadata();
  const edge=Math.max(1,Math.round(height*.32));
  const top=await sharp(image).extract({left:0,top:0,width,height:edge}).png().toBuffer();
  const bottom=await sharp(image).extract({left:0,top:height-edge,width,height:edge}).png().toBuffer();
  const edges=await sharp({create:{width,height:edge*2+12,channels:3,background:'white'}})
   .composite([{input:top,top:0,left:0},{input:bottom,top:edge+12,left:0}]).png().toBuffer();
  let result=extractFields(await readWords(edges,'11'));
  // Stamps in the middle of an image need a full frame pass.
  if(!result.stamp){
   const small=await sharp(image).resize({width:1400,height:1400,fit:'inside'}).png().toBuffer();
   const extra=extractFields(await readWords(small,'11'));
   for(const key of Object.keys(extra))if(!result[key])result[key]=extra[key];
  }
  return result;
 }catch{return {text:'',stamp:''};}
}
function extractFields(lines){
 const parsed=parseStamp(lines),text=parsed.text;
 const label=(pattern)=>{
  const match=text.match(new RegExp('(?:^|\\n)\\s*(?:'+pattern+')\\s*[:=#-]\\s*([^\\n]+)','i'));
  return match?match[1].trim().slice(0,100):'';
 };
 const structure=label('structure\\s*(?:id|no\\.?|number)|tank\\s*(?:id|no\\.?|number)|rwhs\\s*(?:id|no\\.?|number)|shaft\\s*(?:id|no\\.?|number)')||text.match(/\bRWHS[- ]\d{1,5}\b/i)?.[0]||'';
 const cycle=label('service\\s*cycle|cycle\\s*(?:id|no\\.?)?').match(/^\d{1,4}\b/)?.[0]||'';
 const location=label('site\\s*name|location|village|talab|site');
 const block=label('block\\s*(?:name|id|no\\.?|number)?');
 const activity=label('activity|work\\s*type|service\\s*type');
 const stage=activity?inferStage(activity)||STAGES.find(s=>s.replaceAll('_',' ')===activity.toLowerCase())||'':'';
 const labelledTime=(kind)=>{
  const value=label('(?:activity\\s*)?'+kind+'\\s*(?:date\\s*(?:and|&)?\\s*time|time|datetime)?');
  if(!value)return '';
  // A start or end must have its own date and time on the labelled line.
  const full=parseStamp([[{text:value}]]).stamp;
  if(full)return full;
  const clock=value.match(/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\s*(AM|PM)?\b/i);
  if(!clock||!parsed.stamp)return '';
  let hour=Number(clock[1]);if(clock[4]){if(hour<1||hour>12)return '';hour=hour%12+(clock[4].toUpperCase()==='PM'?12:0);}
  return parsed.stamp.slice(0,10)+'T'+String(hour).padStart(2,'0')+':'+clock[2]+':'+(clock[3]||'00');
 };
 return {...parsed,structure,cycle,location,block,stage,start:labelledTime('start'),end:labelledTime('end')};
}
async function captureTime(bytes){
 try{
  const ex=await exifr.parse(bytes,{pick:['DateTimeOriginal','CreateDate'],reviveValues:false});
  const raw=ex?.DateTimeOriginal||ex?.CreateDate;
  if(typeof raw!=='string')return '';
  const m=raw.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  return m?m[1]+'-'+m[2]+'-'+m[3]+'T'+m[4]+':'+m[5]+':'+m[6]:'';
 }catch{return '';}
}
function distance(a,b){if(!a||!b||a.length!==b.length)return Infinity;return a.reduce((s,v,i)=>s+Math.abs(v-b[i]),0)/a.length;}
function hamming(a,b){let n=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])n++;return n;}
async function features(bytes){
 const {data}=await sharp(bytes,{limitInputPixels:20000000}).rotate().resize(16,16,{fit:'fill'}).removeAlpha().raw().toBuffer({resolveWithObject:true});
 const vector=Array.from(data,v=>Math.round(v/8)/32);
 const normalized=await sharp(bytes,{limitInputPixels:20000000}).rotate().resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).png().toBuffer();
 const meta=await sharp(normalized).metadata();
 const gray=await sharp(normalized).extract({left:0,top:0,width:meta.width,height:Math.max(1,Math.floor(meta.height*0.75))}).resize(9,8,{fit:'fill'}).greyscale().raw().toBuffer();
 let hash='';for(let y=0;y<8;y++)for(let x=0;x<8;x++)hash+=gray[y*9+x]>gray[y*9+x+1]?'1':'0';
 return {vector,hash};
}
function csv(text){
 const rows=[];let row=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
 else if(!quoted&&(c===','||c==='\n')){row.push(field.replace(/\r$/,''));field='';if(c==='\n'){rows.push(row);row=[];}}else field+=c;}
 if(field||row.length){row.push(field);rows.push(row);}
 const heads=(rows.shift()||[]).map(s=>s.trim().replace(/^\uFEFF/,'').toLowerCase());
 return rows.map(r=>Object.fromEntries(heads.map((h,i)=>[h,(r[i]||'').trim()])));
}
const siteKey=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function parseSiteMap(text,source){
 if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>180000||typeof source!=='string'||!source.trim()||source.length>150)
  throw Error('Provide a CSV under 180 KB and a source reference under 150 characters.');
 const records=csv(text.replace(/^\uFEFF/,'')),map=new Map();
 if(!records.length||records.length>5000)throw Error('The CSV must contain 1–5,000 site records.');
 for(const row of records){
  const site=row.site,block=row.block,key=siteKey(site);
  if(!key||!block||site.length>100||block.length>100)throw Error('Each row needs a site and block, up to 100 characters each.');
  if(map.has(key)&&siteKey(map.get(key).block)!==siteKey(block))throw Error('Conflicting blocks for site '+site+'. Resolve the source records first.');
  map.set(key,{site,block,source:source.trim()});
 }
 return [...map.values()];
}
async function getSiteMap(db,id){
 const row=await db.get('SELECT entries FROM rwhs_site_maps WHERE project_id=?',id);
 return row?JSON.parse(row.entries):[];
}
function blockSuggestion(row,map){
 const site=row.location||row.stamp?.location||'';
 const match=map.get(siteKey(site));
 const current=row.block||row.stamp?.block||'';
 return {block:current,blockSource:row.blockSource||(current?'Photo text':''),suggestion:match||null,
  status:!site?'missing site':!match?'no mapping':current&&siteKey(current)!==siteKey(match.block)?'conflict':current?'matches':'available'};
}
const DAILY_DEFAULTS={pre:[10,15],desilting:[8,12],filter_media:[8,12],post:[10,15]};
function dailyServices(rows,settings={}){
 const days={};
 for(const r of rows){
  if(!r.structure||!r.time||!STAGES.includes(r.stage)||!Number.isFinite(Date.parse(r.time)))continue;
  const category=r.stage==='pre'||r.stage==='post'||r.stage==='desilting'?r.stage:/^(remove_|fill_)/.test(r.stage)?'filter_media':null;
  if(!category)continue;
  const day=r.time.slice(0,10);days[day]??={};days[day][category]??=new Set();days[day][category].add([r.block||r.stamp?.block,r.location,r.structure].map(siteKey).join('|'));
 }
 const results=[];
 for(const [day,groups] of Object.entries(days).sort())for(const [category,structures] of Object.entries(groups)){
  const range=(settings.dailyLimits||DAILY_DEFAULTS)[category];if(!range)continue;
  const count=structures.size;
  results.push({day,category,count,min:range[0],max:range[1],assessment:count<range[0]?'below proposed minimum':count>range[1]?'above proposed maximum':'within proposed range'});
 }
 return results;
}
// Only verified attendance records can link workers. Never infer them from similar clothes.
function visits(rows){
 return rows.flatMap(r=>{
  const start=Date.parse(r.time),end=Date.parse(r.endtime);
  if(!r.confirmed||!siteKey(r.location)||!(end>start))return [];
  return [...new Set(String(r.workers||'').split(/[,;]+/).map(siteKey).filter(id=>id&&!['unknown','na','n/a','-','none'].includes(id)))].map(id=>({
   id,start,end,block:r.block||'',location:r.location,file:r.file,time:r.time,stage:r.stage,structure:r.structure
  }));
 });
}
async function workerConflicts(db,project,rows){
 const current=visits(rows),byWorker=new Map(),issues=[];
 if(!current.length)return {count:0,issues};
 for(const v of current)byWorker.set(v.id,[]);
 for(const item of await db.all('SELECT project_id,visits FROM rwhs_attendance WHERE project_id<>?',project)){
  for(const v of JSON.parse(item.visits))byWorker.get(v.id)?.push({...v,project:item.project_id});
 }
 for(const v of current){
  const prior=byWorker.get(v.id);
  for(const other of prior){
   if(siteKey(other.location)===siteKey(v.location)&&(!v.block||!other.block||siteKey(other.block)===siteKey(v.block)))continue;
   const gap=(Math.max(other.start,v.start)-Math.min(other.end,v.end))/60000;
   if(gap>=60)continue;
   const ref=other.project?'Review #'+other.project+' / ':'';
   issues.push({...v,type:gap<0?'conflict':'review',otherFile:ref+other.file,otherSite:other.location,otherBlock:other.block,otherStart:other.start,otherEnd:other.end,
    message:'Worker ID '+v.id+' · '+v.location+' and '+other.location+' ('+ref+other.time+'). '+(gap<0?'Recorded shifts overlap.':'Only '+Math.floor(gap)+' minutes between shifts. Check travel time.')});
  }
  prior.push(v);
 }
 return {count:current.length,issues};
}
function validate(rows,settings={}){
 const issues=[];const groups=new Map();
 const window=require('./planner').postWindow(settings.start||rows.find(r=>r.time)?.time);
 const siteHistory=new Map();
 for(const r of rows){
  const k=[r.block||r.stamp?.block,r.location||r.structure,r.cycle||'1'].map(siteKey).join('|');
  if(r.stage==='post'&&r.time&&window&&(r.time.slice(0,10)<window.first||r.time.slice(0,10)>window.last))
   issues.push({type:'conflict',file:r.file,message:'Post-service must fall between 3 and 7 July 2026 inclusive.'});
  if(!r.time||!Number.isFinite(Date.parse(r.time))||(!r.location&&!r.structure))continue;
  if(!siteHistory.has(k))siteHistory.set(k,[]);
  siteHistory.get(k).push(r);
 }
 for(const entries of siteHistory.values()){
  const latest=select=>entries.filter(select).map(r=>(r.endtime||r.time).slice(0,10)).sort().at(-1);
  const last=latest(r=>!['pre','post','other'].includes(r.stage)&&STAGES.includes(r.stage));
  const pre=latest(r=>r.stage==='pre');
  for(const r of entries.filter(r=>r.stage==='post')){
   if(!pre)issues.push({type:'review',file:r.file,message:'Missing dated pre-service evidence for this site and cycle.'});
   else if(r.time.slice(0,10)<=pre)issues.push({type:'conflict',file:r.file,message:'Post-service must be on a later day than pre-service for this site and cycle.'});
   if(!last)issues.push({type:'review',file:r.file,message:'Check final site work before post-service. No dated work found.'});
   else if(r.time.slice(0,10)<=last)issues.push({type:'conflict',file:r.file,message:'Post-service must be on a later date than the last site work in this cycle ('+last+').'});
  }
 }
 const teams=new Map();
 for(const r of rows){
  if(!r.structure||!r.time||!STAGES.includes(r.stage)||r.stage==='other'){
   const missing=[];if(!r.structure)missing.push('structure ID');if(!r.time)missing.push('time');if(!STAGES.includes(r.stage)||r.stage==='other')missing.push('activity');
   issues.push({type:'review',file:r.file,message:'Missing '+missing.join(', ')+'.'});continue;
  }
  const t=Date.parse(r.time);if(!Number.isFinite(t)){issues.push({type:'review',file:r.file,message:'Invalid timestamp.'});continue;}
  if(r.endtime){const end=Date.parse(r.endtime);if(!Number.isFinite(end)||end<t)issues.push({type:'conflict',file:r.file,message:'Invalid activity end time.'});else if(RANGES[r.stage]){const minutes=(end-t)/60000,[min,max]=RANGES[r.stage];if(minutes<min||minutes>max)issues.push({type:'review',file:r.file,message:'Recorded duration '+minutes+' min differs from the proposed '+min+'–'+max+' min range.'});}}
  if(settings.start&&r.time.slice(0,10)<settings.start||settings.end&&r.time.slice(0,10)>settings.end&&r.stage!=='post'||settings.postEnd&&r.time.slice(0,10)>settings.postEnd)issues.push({type:'conflict',file:r.file,message:'Outside the configured date window.'});
  const clock=r.time.match(/T(\d\d):(\d\d)/);if(clock&&(Number(clock[1])*60+Number(clock[2])<420||Number(clock[1])*60+Number(clock[2])>1080))issues.push({type:'conflict',file:r.file,message:'Outside 07:00–18:00 site hours.'});
  const site=[r.block||r.stamp?.block,r.location].map(siteKey).join(' / ');
  const group=site+' / '+siteKey(r.structure)+' / cycle '+siteKey(r.cycle||'1');
  if(!groups.has(group))groups.set(group,[]);groups.get(group).push({...r,t});
  const end=Date.parse(r.endtime);
  if(end>=t&&(r.endtime.slice(0,10)!==r.time.slice(0,10)||r.endtime.slice(11,16)>'18:00'))
   issues.push({type:'conflict',file:r.file,message:'Activity ends outside the same 07:00–18:00 working day.'});
  if(r.team&&r.location&&r.confirmed&&end>=t&&!r.photoOnly){
   const team=siteKey(r.team)+'|'+r.time.slice(0,10);
   if(!teams.has(team))teams.set(team,[]);
   teams.get(team).push({site,t,end,r});
  }
 }
 for(const visits of teams.values()){
  visits.sort((a,b)=>a.t-b.t);
  let previous;
  for(const v of visits){
   if(previous&&previous.site!==v.site){
    const gap=(v.t-previous.end)/60000;
    if(gap<60)issues.push({type:gap<0?'conflict':'review',file:v.r.file,
     message:'Team '+v.r.team+' at '+previous.r.location+' and '+v.r.location+
      (gap<0?' has overlapping recorded times.':' has only '+Math.floor(gap)+' min between records. Check the 60 min travel estimate.')});
   }
   if(!previous||previous.end<v.end)previous=v;
  }
 }
 for(const [structure,items] of groups){
  items.sort((a,b)=>a.t-b.t);let highest=-1;const seen=new Set();
  const preDates=new Set(items.filter(r=>r.stage==='pre').map(r=>r.time.slice(0,10)));
  for(const r of items)if(r.stage==='post'&&preDates.has(r.time.slice(0,10))){
   issues.push({type:'conflict',file:r.file,message:structure+': pre-service and post-service share the date '+r.time.slice(0,10)+'. The client requires different dates.'});
  }
  let highestTime=-Infinity,highestStage='',priorEnd=-Infinity;
  const media=items.filter(x=>x.stage==='cleaning'||/^(remove|fill)_/.test(x.stage));
  const required=ORDER.slice(ORDER.indexOf('cleaning'),ORDER.indexOf('recharge_test'));
  const incomplete=required.filter(stage=>!media.some(x=>x.stage===stage));
  for(const r of items){
   const rank=ORDER.indexOf(r.stage);
   if(r.stage==='recharge_test'){
    if(incomplete.length)issues.push({type:'review',file:r.file,message:'Recharge test prerequisites missing for this structure: '+incomplete.join(', ')+'.'});
    const last=Math.max(...media.map(x=>Math.max(x.t,Date.parse(x.endtime)||x.t)));
    const wait=(r.t-last)/60000;
    const uncertain=r.photoOnly||media.some(x=>x.photoOnly||!x.endtime);
    const target=settings.start==='2026-06-16'&&settings.end==='2026-07-02'?195:120;
    if(Number.isFinite(wait)&&wait<target)issues.push({type:uncertain?'review':'conflict',file:r.file,
     message:wait<0?'Recharge test precedes completion of cleaning or filter work.':'Recharge test gap is '+Math.floor(wait)+' min. At least '+target+' min required after cleaning and refill.'});
    else if(uncertain)issues.push({type:'review',file:r.file,message:'Confirm actual completion and recharge test start to verify the '+target+' min wait.'});
   }
   if(rank<highest)issues.push({type:r.t===highestTime?'review':'conflict',file:r.file,message:structure+': '+r.stage+(r.t===highestTime?' shares a timestamp with ':' appears after ')+highestStage+'.'});
   if(rank>highest&&r.t<priorEnd)issues.push({type:'conflict',file:r.file,message:r.stage+' starts before the previous activity ends.'});
   if(rank>highest){highest=rank;highestTime=r.t;highestStage=r.stage;}seen.add(r.stage);
   if(r.endtime&&Number.isFinite(Date.parse(r.endtime)))priorEnd=Math.max(priorEnd,Date.parse(r.endtime));
  }
  const missing=ORDER.filter(s=>!seen.has(s));if(missing.length)issues.push({type:'review',file:structure,message:'No labelled evidence for '+missing.join(', ')+'.'});
 }
 return issues;
}
async function init(db){
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_attendance(project_id BIGINT PRIMARY KEY, visits '+(db.local?'TEXT':'LONGTEXT')+')');
 const id=db.local?'INTEGER PRIMARY KEY AUTOINCREMENT':'BIGINT PRIMARY KEY AUTO_INCREMENT';
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_projects(id '+id+', name VARCHAR(150), settings TEXT, result '+(db.local?'TEXT':'LONGTEXT')+', created VARCHAR(32))');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_audit(id '+id+', project_id BIGINT, user_id BIGINT, created VARCHAR(32), changes '+(db.local?'TEXT':'LONGTEXT')+')');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_archives(project_id BIGINT, part_no INT, payload '+(db.local?'BLOB':'MEDIUMBLOB')+', PRIMARY KEY(project_id,part_no))');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_hashes(project_id BIGINT, file VARCHAR(300), sha VARCHAR(64), hash VARCHAR(64))');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_samples(id '+id+', stage VARCHAR(40), vector '+(db.local?'TEXT':'LONGTEXT')+')');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_jobs(project_id BIGINT PRIMARY KEY, state VARCHAR(20), done INT, total INT, message TEXT)');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_ocr_cache(cache_key VARCHAR(80) PRIMARY KEY, result '+(db.local?'TEXT':'LONGTEXT')+')');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_site_maps(project_id BIGINT PRIMARY KEY, entries '+(db.local?'TEXT':'LONGTEXT')+', updated VARCHAR(32), user_id BIGINT)');
 await db.run("UPDATE rwhs_jobs SET state='interrupted',message='Server restarted. Retry processing from the saved ZIP.' WHERE state='processing'");
}
function routes(app,db){
 const upload=multer({limits:{fileSize:40*1024*1024,files:1,fields:4,fieldSize:2048}}).single('zip');
 let processing=false;
 async function processArchive(projectId,archive){
  try{
   const entries=new AdmZip(archive).getEntries();
   const photos=entries.filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
   await db.run("UPDATE rwhs_jobs SET state='processing',done=0,total=?,message='' WHERE project_id=?",photos.length,projectId);
   const manifest=entries.find(e=>e.entryName.toLowerCase()==='manifest.csv');
   const meta=new Map((manifest?csv(manifest.getData().toString('utf8')):[]).map(m=>[m.file,m]));
   const samples=(await db.all('SELECT stage,vector FROM rwhs_samples')).map(s=>({...s,vector:JSON.parse(s.vector)}));
   const prior=await db.all('SELECT project_id,file,sha,hash FROM rwhs_hashes');
   const rows=[],stampCache=new Map();
   for(const e of photos){
    if(e.header.size>20*1024*1024)throw Error('A photo exceeds 20 MB.');
    const bytes=e.getData(),sha=crypto.createHash('sha256').update(bytes).digest('hex');
    let cached=stampCache.get(sha);
    if(!cached){
     const f=await features(bytes);
     const thumb=await sharp(bytes,{limitInputPixels:20000000}).rotate().resize(240,160,{fit:'inside'}).webp({quality:72}).toBuffer();
     const cacheKey='edges-v3:'+sha;
     const saved=await db.get('SELECT result FROM rwhs_ocr_cache WHERE cache_key=?',cacheKey);
     const stamp=saved?JSON.parse(saved.result):await readStamp(bytes);
     if(!saved&&stamp.text)await db.run('REPLACE INTO rwhs_ocr_cache(cache_key,result) VALUES(?,?)',cacheKey,JSON.stringify(stamp));
     cached={f,thumb:thumb.toString('base64'),captured:await captureTime(bytes),stamp};
     stampCache.set(sha,cached);
    }
    const {f,thumb,captured,stamp}=cached,m=meta.get(e.entryName)||{};
    let nearest=null;for(const s of samples){const d=distance(f.vector,s.vector);if(!nearest||d<nearest.d)nearest={stage:s.stage,d};}
    const duplicate=rows.find(r=>r.sha===sha)||prior.find(r=>r.sha===sha)||rows.find(r=>hamming(r.hash,f.hash)<=5)||prior.find(r=>hamming(r.hash,f.hash)<=5);
    const filenameStage=inferStage(e.entryName);
    const parts=e.entryName.replaceAll('\\','/').split('/');
    const pos=parts.indexOf('Activities');
    const folders=parts.slice(0,pos<0?-1:pos);
    const structured=folders.length>=2&&(pos>=0||folders.length===2||/^maintenance of rwhs/i.test(folders[0]));
    const folderBlock=structured?folders.at(-2):'',folderSite=structured?folders.at(-1):'';
    rows.push({file:e.entryName.slice(0,300),workers:(m.workers||m.worker_id||'').slice(0,100),team:(m.team||'').slice(0,100),location:m.location||folderSite||stamp.location||'',block:m.block||folderBlock||stamp.block||'',blockSource:m.block?'ZIP manifest':folderBlock?'ZIP folder':stamp.block?'Photo text':'',structure:m.structure||stamp.structure||(pos>=0&&parts[pos+2]?.match(/^RWHS[ _-]+(\d+)$/i)?.[1])||'',cycle:m.cycle||stamp.cycle||'',time:m.time||stamp.start||'',endtime:m.endtime||stamp.end||'',stage:STAGES.includes(m.stage)?m.stage:stamp.stage||filenameStage||'',confirmed:false,filenameStage,captured,stamp,suggestion:nearest&&nearest.d<0.15?nearest.stage:'',sha,hash:f.hash,vector:f.vector,thumb,duplicate:duplicate?(duplicate.project_id?'Review #'+duplicate.project_id+' · ':'')+duplicate.file:'',duplicateType:duplicate?(duplicate.sha===sha?'identical':'similar'):''});
    if(rows.length%5===0||rows.length===photos.length)await db.run('UPDATE rwhs_jobs SET done=? WHERE project_id=?',rows.length,projectId);
   }
   await db.run('UPDATE rwhs_projects SET result=? WHERE id=?',JSON.stringify(rows),projectId);
   await db.run('DELETE FROM rwhs_hashes WHERE project_id=?',projectId);
   for(const item of rows)await db.run('INSERT INTO rwhs_hashes(project_id,file,sha,hash) VALUES(?,?,?,?)',projectId,item.file,item.sha,item.hash);
   await db.run("UPDATE rwhs_jobs SET state='complete',message='' WHERE project_id=?",projectId);
   app.locals.compareReview?.(projectId);
  }catch(e){
   await db.run("UPDATE rwhs_jobs SET state='failed',message=? WHERE project_id=?",String(e.message).slice(0,500),projectId).catch(()=>{});
  }finally{processing=false;}
 }
 app.get('/api/rwhs/projects',async(req,res)=>res.json(await db.all('SELECT id,name,created FROM rwhs_projects ORDER BY id DESC')));
 app.get('/api/rwhs/projects/:id',async(req,res)=>{
  const p=await db.get('SELECT * FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  res.json({id:p.id,name:p.name,settings:JSON.parse(p.settings),job:await db.get('SELECT state,done,total,message FROM rwhs_jobs WHERE project_id=?',p.id),
   siteMappings:await getSiteMap(db,p.id),rows:JSON.parse(p.result).map(r=>({...r,filenameStage:r.filenameStage||inferStage(r.file),
    block:r.block||r.stamp?.block||'',blockSource:r.blockSource||(r.stamp?.block?'Photo text':'')}))});
 });
 app.post('/api/rwhs/projects/:id/site-map',async(req,res)=>{
  const p=await db.get('SELECT id FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  let entries;try{entries=parseSiteMap(req.body?.csv,req.body?.source);}catch(e){return res.status(400).json({error:e.message});}
  const before=await getSiteMap(db,p.id),created=new Date().toISOString();
  await db.run('REPLACE INTO rwhs_site_maps(project_id,entries,updated,user_id) VALUES(?,?,?,?)',p.id,JSON.stringify(entries),created,0);
  await db.run('INSERT INTO rwhs_audit(project_id,user_id,created,changes) VALUES(?,?,?,?)',p.id,0,created,JSON.stringify({type:'site mapping',before,after:entries}));
  res.json({count:entries.length});
 });
 app.get('/api/rwhs/projects/:id/progress',async(req,res)=>{
  const job=await db.get('SELECT state,done,total,message FROM rwhs_jobs WHERE project_id=?',req.params.id);
  if(!job)return res.sendStatus(404);res.json(job);
 });
 app.post('/api/rwhs/projects',upload,async(req,res)=>{
  if(processing||deepReading)return res.status(429).json({error:'Another photo or ZIP is being processed. Please wait.'});
  if(!req.file)return res.status(400).json({error:'Choose a ZIP.'});
  processing=true;
  try{
   const entries=new AdmZip(req.file.buffer).getEntries();
   if(entries.length>600||entries.reduce((n,e)=>n+e.header.size,0)>100*1024*1024)throw Error('ZIP exceeds 600 entries or 100 MB expanded.');
   const manifest=entries.find(e=>e.entryName.toLowerCase()==='manifest.csv');
   if(manifest&&manifest.header.size>1024*1024)throw Error('Manifest too large.');
   const photos=entries.filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
   if(!photos.length||photos.length>500)throw Error('ZIP must contain 1–500 supported photos.');
   const settings={};for(const k of ['start','end','postEnd']){const v=req.body[k]||'';if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Use ISO dates.');settings[k]=v;}
   const name=String(req.body.name||req.file.originalname).slice(0,150);
   const r=await db.run('INSERT INTO rwhs_projects(name,settings,result,created) VALUES(?,?,?,?)',name,JSON.stringify(settings),'[]',new Date().toISOString());
   const id=Number(r.lastInsertRowid);
   for(let offset=0;offset<req.file.buffer.length;offset+=512*1024)await db.run('INSERT INTO rwhs_archives(project_id,part_no,payload) VALUES(?,?,?)',id,offset/(512*1024),req.file.buffer.subarray(offset,offset+512*1024));
   await db.run("INSERT INTO rwhs_jobs(project_id,state,done,total,message) VALUES(?,'processing',0,?,'')",id,photos.length);
   res.status(202).json({id});
   setImmediate(()=>processArchive(id,req.file.buffer));
  }catch(e){processing=false;res.status(400).json({error:e.message||'Could not read ZIP.'});}
 });
 app.post('/api/rwhs/projects/:id/retry',async(req,res)=>{
  if(processing)return res.status(429).json({error:'Another ZIP is being processed.'});
  const job=await db.get('SELECT state FROM rwhs_jobs WHERE project_id=?',req.params.id);
  if(!job||!['failed','interrupted'].includes(job.state))return res.status(400).json({error:'Only interrupted or failed jobs can be retried.'});
  const parts=await db.all('SELECT payload FROM rwhs_archives WHERE project_id=? ORDER BY part_no',req.params.id);
  if(!parts.length)return res.status(404).json({error:'Original ZIP unavailable.'});
  processing=true;
  await db.run("UPDATE rwhs_jobs SET state='processing',done=0,message='' WHERE project_id=?",req.params.id);
  res.status(202).json({id:Number(req.params.id)});
  setImmediate(()=>processArchive(req.params.id,Buffer.concat(parts.map(p=>Buffer.from(p.payload)))));
 });
 let deepReading=false;
 app.post('/api/rwhs/projects/:id/photos/:index/rescan',async(req,res)=>{
  if(deepReading||processing)return res.status(429).json({error:'Another photo or ZIP is being processed.'});
  const index=Number(req.params.index);
  if(!Number.isSafeInteger(index)||index<0)return res.status(400).json({error:'Invalid photo.'});
  deepReading=true;
  try{
   const project=await db.get('SELECT result FROM rwhs_projects WHERE id=?',req.params.id);
   if(!project)return res.status(404).json({error:'Review not found.'});
   const rows=JSON.parse(project.result);if(!rows[index])return res.status(404).json({error:'Photo not found.'});
   const parts=await db.all('SELECT payload FROM rwhs_archives WHERE project_id=? ORDER BY part_no',req.params.id);
   if(!parts.length)return res.status(404).json({error:'Original ZIP unavailable. Reimport it to rescan.'});
   const entries=new AdmZip(Buffer.concat(parts.map(p=>Buffer.from(p.payload)))).getEntries()
    .filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
   const bytes=entries[index]?.getData();if(!bytes)return res.status(404).json({error:'Original photo unavailable.'});
   const image=await sharp(bytes,{limitInputPixels:20000000}).rotate().resize({width:2800,height:2800,fit:'inside',withoutEnlargement:true}).png().toBuffer();
   const stamp=extractFields(await readWords(image,'11'));
   const row=rows[index];row.stamp=stamp;row.confirmed=false;
   row.structure ||= stamp.structure||'';row.cycle ||= stamp.cycle||'';row.location ||= stamp.location||'';
   row.time ||= stamp.start||'';row.endtime ||= stamp.end||'';row.stage ||= stamp.stage||'';
   await db.run('UPDATE rwhs_projects SET result=? WHERE id=?',JSON.stringify(rows),req.params.id);
   res.json({stamp});
  }catch(error){res.status(400).json({error:error.message||'Photo rescan failed.'});}
  finally{deepReading=false;}
 });
 app.get('/api/rwhs/projects/:id/export',async(req,res)=>{
  const p=await db.get('SELECT * FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  const parts=await db.all('SELECT payload FROM rwhs_archives WHERE project_id=? ORDER BY part_no',p.id);
  if(!parts.length)return res.status(404).json({error:'Original archive unavailable for this older review. Reimport the ZIP.'});
  const original=Buffer.concat(parts.map(x=>Buffer.from(x.payload))),rows=JSON.parse(p.result);
  const out=new AdmZip();out.addFile('original.zip',original);
  if(!rows.length)return res.status(409).json({error:'Wait for processing to finish.'});
  const {quote,addReview}=require('./review-export');
  const result=await checkReview(p,rows);
  const archive=await app.locals.reviewPairs?.(Number(p.id));
  result.archiveNote=archive?'See previous-photo-matches.csv for the saved archive comparison.':'Previous photo matches are unavailable or still processing. Check Site duplicates before sign-off.';
  if(archive)out.addFile('previous-photo-matches.csv',archive);
  addReview(out,original,rows,result,p.name);
  const manifest=['file,location,block,block_source,structure,cycle,team,workers,time,endtime,observed,stage',...rows.map(r=>[r.file,r.location,r.block||r.stamp?.block,r.blockSource,r.structure,r.cycle,r.team,r.workers,r.time,r.endtime,r.observed||r.stamp?.stamp||r.captured,r.stage].map(quote).join(','))].join('\n');
  out.addFile('reviewed-records.csv',Buffer.from(manifest));
  out.addFile('review-history.json',Buffer.from(JSON.stringify(await db.all('SELECT user_id,created,changes FROM rwhs_audit WHERE project_id=? ORDER BY id',p.id),null,2)));
  out.addFile('verification.json',Buffer.from(JSON.stringify({...result,settings:JSON.parse(p.settings),note:'Photo files unchanged. Times are reviewed records.'},null,2)));
  res.type('application/zip').attachment('rwhs-review-'+p.id+'.zip').send(out.toBuffer());
 });
 app.post('/api/rwhs/projects/:id/review',async(req,res)=>{
  const p=await db.get('SELECT * FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  const rows=JSON.parse(p.result), edits=req.body?.rows;
  if(!Array.isArray(edits)||edits.length!==rows.length)return res.status(400).json({error:'Invalid review.'});
  const mappings=new Map((await getSiteMap(db,p.id)).map(m=>[siteKey(m.site),m]));
  const before=rows.map(r=>({stage:r.stage,structure:r.structure,cycle:r.cycle||'',team:r.team||'',workers:r.workers||'',time:r.time,endtime:r.endtime,observed:r.observed||r.stamp?.stamp||r.captured||'',location:r.location||'',block:r.block||r.stamp?.block||'',blockSource:r.blockSource||(r.stamp?.block?'Photo text':''),confirmed:!!r.confirmed}));
  for(let i=0;i<rows.length;i++){
   const e=edits[i];if(!e||!['',...STAGES].includes(e.stage)||typeof e.structure!=='string'||e.structure.length>100||typeof e.time!=='string'||e.time.length>40||typeof e.endtime!=='string'||e.endtime.length>40)return res.status(400).json({error:'Invalid row.'});
   Object.assign(rows[i],{workers:typeof e.workers==='string'?e.workers.trim().slice(0,100):before[i].workers,team:typeof e.team==='string'?e.team.trim().slice(0,100):before[i].team,stage:e.stage,structure:e.structure,cycle:typeof e.cycle==='string'?e.cycle.trim().slice(0,40):'',time:e.time,endtime:e.endtime,observed:typeof e.observed==='string'?e.observed.slice(0,40):'',location:typeof e.location==='string'?e.location.slice(0,100):'',confirmed:e.confirmed===true});
   rows[i].block=before[i].block;rows[i].blockSource=before[i].blockSource;
   if(e.applyMapping===true){
    const mapping=mappings.get(siteKey(rows[i].location));
    if(!mapping)return res.status(400).json({error:'No site mapping for '+rows[i].location+'. Reload the mapping and review.'});
    rows[i].block=mapping.block;rows[i].blockSource='Site mapping: '+mapping.source;
   }
  }
  const changes=rows.flatMap((r,i)=>{const after={stage:r.stage,structure:r.structure,cycle:r.cycle||'',team:r.team||'',workers:r.workers||'',time:r.time,endtime:r.endtime,observed:r.observed,location:r.location,block:r.block,blockSource:r.blockSource,confirmed:r.confirmed};return JSON.stringify(before[i])===JSON.stringify(after)?[]:[{file:r.file,before:before[i],after}];});
  await db.run('UPDATE rwhs_projects SET result=? WHERE id=?',JSON.stringify(rows),p.id);
  await db.run('REPLACE INTO rwhs_attendance(project_id,visits) VALUES(?,?)',p.id,JSON.stringify(visits(rows)));
  if(changes.length)await db.run('INSERT INTO rwhs_audit(project_id,user_id,created,changes) VALUES(?,?,?,?)',p.id,0,new Date().toISOString(),JSON.stringify(changes));res.json({ok:true});
 });
 app.post('/api/rwhs/projects/:id/train',async(req,res)=>{
  const p=await db.get('SELECT result FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  const rows=JSON.parse(p.result);let count=0;
  for(const r of rows)if(r.confirmed&&STAGES.includes(r.stage)&&r.stage!=='other'){await db.run('INSERT INTO rwhs_samples(stage,vector) VALUES(?,?)',r.stage,JSON.stringify(r.vector));count++;}
  res.json({count});
 });
 async function checkReview(p,rows){
  const observations=rows.map(r=>({...r,photoOnly:!r.time,time:r.time||r.observed||r.stamp?.stamp||r.captured||''})),issues=validate(observations,JSON.parse(p.settings));
  const mappings=new Map((await getSiteMap(db,p.id)).map(m=>[siteKey(m.site),m]));
  for(const r of rows){
   const mapping=mappings.get(siteKey(r.location||r.stamp?.location)),block=r.block||r.stamp?.block||'';
   if(!block)issues.push({type:'review',file:r.file,message:'Block is missing. Review the site mapping.'});
   else if(mapping&&siteKey(block)!==siteKey(mapping.block))issues.push({type:'review',file:r.file,message:'Block differs from the supplied site mapping. Verify the source.'});
   else if(!mapping&&r.blockSource?.startsWith('Site mapping:'))issues.push({type:'review',file:r.file,message:'The saved block has no matching site in the current mapping. Review the source.'});
  }
  for(const r of rows)if(!r.confirmed)issues.push({type:'review',file:r.file,message:'Extracted or suggested fields have not been confirmed.'});
  for(const r of rows)if(!r.time&&(r.observed||r.stamp?.stamp||r.captured))issues.push({type:'review',file:r.file,message:'Photo time is available. Actual activity start remains unconfirmed.'});
  
  const counts={};for(const r of rows)if(r.time&&r.stage&&r.stage!=='other'){const day=r.time.slice(0,10);counts[day]??={};counts[day][r.stage]=(counts[day][r.stage]||0)+1;}
  const daily=dailyServices(observations,JSON.parse(p.settings));
  const byFile=new Map(observations.map(r=>[r.file,r]));
  const detailed=issues.map(i=>{const r=byFile.get(i.file);return {...i,block:r?.block||r?.stamp?.block||'',structure:r?.structure||'',stage:r?.stage||'',time:r?.time||''};});
  const staff=await workerConflicts(db,p.id,rows);
  detailed.push(...staff.issues);
  return {issues:detailed,workerRecords:staff.count,counts,daily,status:detailed.some(i=>i.type==='conflict')?'possible conflict':detailed.length?'insufficient evidence':'consistent with labelled evidence'};
 }
 app.get('/api/rwhs/projects/:id/check',async(req,res)=>{
  const p=await db.get('SELECT * FROM rwhs_projects WHERE id=?',req.params.id);if(!p)return res.sendStatus(404);
  res.json(await checkReview(p,JSON.parse(p.result)));
 });
}
module.exports={workerConflicts,extractFields,readStamp,init,routes,validate,dailyServices,parseSiteMap,siteKey,STAGES,inferStage};

