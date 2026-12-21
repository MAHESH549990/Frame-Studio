const sharp=require('sharp');
const {archive}=require('./project-archive');
const crypto=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');

// Deterministic editing instructions. No generative image service is invoked.
const EDITING_INSTRUCTIONS='Keep the original timestamp visible inside the selected panel. Add a labelled correction within that panel. Preserve pixels outside the panel and save the reason and history separately.';
const escapeXml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function validDate(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
}
function validPanel(p,width,height){
 return p&&['left','top','width','height'].every(k=>Number.isSafeInteger(p[k]))&&
  p.left>=0&&p.top>=0&&p.width>=240&&p.height>=100&&p.left+p.width<=width&&p.top+p.height<=height;
}
async function renderCorrection(bytes,date,time,panel){
 if(!validDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Enter a valid date and time.');
 const meta=await sharp(bytes,{limitInputPixels:40000000}).metadata();
 if(!['jpeg','png','webp'].includes(meta.format))throw Error('Unsupported photo.');
 // Keep the entire original panel visible. Fit it into the upper part of the
 // selected rectangle without cropping, then label the correction below it.
 const image=await sharp(bytes,{limitInputPixels:40000000}).autoOrient().png().toBuffer({resolveWithObject:true});
 if(!validPanel(panel,image.info.width,image.info.height))throw Error('Select the complete timestamp panel within the photo (at least 240 × 100 pixels).');
 const {left,top,width,height}=panel,band=Math.min(86,Math.max(38,Math.round(height*.22)));
 const originalPanel=await sharp(image.data).extract({left,top,width,height})
  .resize(width,height-band,{fit:'fill'}).png().toBuffer();
 const font=Math.min(20,Math.max(12,Math.floor(band*.32)));
 const caption=Buffer.from(`<svg width="${width}" height="${band}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#17324d"/><text x="8" y="${Math.round(band*.43)}" font-family="DejaVu Sans,sans-serif" font-size="${font}" font-weight="bold" fill="#ffffff">Corrected Date &amp; Time</text><text x="8" y="${Math.round(band*.86)}" font-family="DejaVu Sans,sans-serif" font-size="${font}" fill="#ffffff">${escapeXml(date+' '+time)} · Planned</text></svg>`);
 const replacement=await sharp(originalPanel).extend({top:0,bottom:band,left:0,right:0,background:'#17324d'})
  .composite([{input:caption,left:0,top:height-band}]).png().toBuffer();
 return sharp(image.data).composite([{input:replacement,left,top}]).png().toBuffer();
}
async function init(db){
 await db.run('CREATE TABLE IF NOT EXISTS site_corrections (id VARCHAR(36) PRIMARY KEY, source_sha VARCHAR(64) NOT NULL, image_id BIGINT NOT NULL, details '+(db.local?'TEXT':'LONGTEXT')+' NOT NULL)');
}
function install(app,dir,db){
 const store=archive(dir,db),base='/api/site-corrections';
 let planCache,planMtime;
 function importedPlan(){
  if(!db.local)return null;
  const file=path.join(dir,'site-correction-plan.json');
  try{
   const mtime=fs.statSync(file).mtimeMs;
   if(mtime!==planMtime){planCache=JSON.parse(fs.readFileSync(file,'utf8'));planMtime=mtime;}
   return planCache;
  }catch{return null;}
 }
 const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 app.get(base+'/catalog',async(req,res)=>{
  const query=String(req.query.q||'').trim().toLowerCase().slice(0,100);
  const page=Math.max(0,Math.min(10000,Number.parseInt(req.query.page,10)||0));
  const all=(await store.rows()).filter(r=>validSha(r.sha)&&(!query||
   [r.block,r.site,r.activity,r.id].join(' ').toLowerCase().includes(query)));
  res.json({total:all.length,records:all.slice(page*30,page*30+30).map(r=>({
   id:r.id,sha:r.sha,block:r.block,site:r.site,activity:r.activity
  }))});
 });
 app.get(base+'/sources/:sha',async(req,res)=>{
  if(!validSha(req.params.sha))return res.sendStatus(400);
  const plan=importedPlan();
  const records=(await store.rows()).filter(r=>r.sha===req.params.sha).map(r=>{
   const p=plan?.[String(r.id)];
   const matched=p&&p.sha===r.sha&&!p.flags.length;
   return {id:r.id,block:r.block,site:r.site,activity:r.activity,recorded:r.actual,
    planned:plan?(matched?p.plannedAt:''):r.proposedStart,
    planFlags:plan?(p?.flags?.length?p.flags:matched?[]:['Excel mapping needs review']):[],
    planSource:plan?'Simulated Excel plan':'Existing planning archive'};
  });
  res.json({records,instructions:EDITING_INSTRUCTIONS});
 });
 app.get(base+'/source-photo/:sha',async(req,res)=>{
  if(!validSha(req.params.sha))return res.sendStatus(400);
  try{
   const bytes=await store.read(req.params.sha);
   let photo=sharp(bytes,{limitInputPixels:40000000}).autoOrient();
   if(req.query.preview==='1')photo=photo.resize(320,200,{fit:'inside',withoutEnlargement:true});
   const png=await photo.png().toBuffer();
   res.type('png').send(png);
  }catch{return res.sendStatus(404);}
 });
 app.get(base+'/history/:sha',async(req,res)=>{
  if(!validSha(req.params.sha))return res.sendStatus(400);
  const rows=await db.all('SELECT id,image_id,details FROM site_corrections WHERE source_sha=?',req.params.sha);
  res.json(rows.map(r=>({id:r.id,imageId:r.image_id,...JSON.parse(r.details)})).sort((a,b)=>b.created.localeCompare(a.created)));
 });
 app.get(base+'/copy/:id',async(req,res)=>{
  if(!/^[a-f0-9-]{36}$/.test(req.params.id))return res.sendStatus(400);
  const row=await db.get('SELECT image_id FROM site_corrections WHERE id=?',req.params.id);
  if(!row)return res.sendStatus(404);
  const image=await db.image('SELECT bytes FROM images WHERE id=?',row.image_id);
  if(!image)return res.sendStatus(404);
  res.type('png').attachment('corrected-'+req.params.id+'.png').send(Buffer.from(image.bytes));
 });
 app.post(base,async(req,res)=>{
  const {sha,recordId,date,time,reason,panel}=req.body||{};
  if(!validSha(sha)||typeof recordId!=='string'||!validDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||typeof reason!=='string'||!reason.trim()||reason.length>1000)
   return res.status(400).json({error:'Select a source and enter a valid date, time and correction reason.'});
  const source=(await store.rows()).find(r=>r.sha===sha&&String(r.id)===recordId);
  if(!source)return res.status(404).json({error:'Source mapping not found.'});
  const bytes=await store.read(sha);
  let copy;
  try{copy=await renderCorrection(bytes,date,time,panel);}
  catch(e){return res.status(400).json({error:e.message});}
  const id=crypto.randomUUID(),created=new Date().toISOString();
  const details={recordId,block:source.block,site:source.site,activity:source.activity,originalRecorded:source.actual||null,plannedDate:date,plannedTime:time,reason:reason.trim(),created,sourceSha:sha,panel,layout:'labelled-panel'};
  const imageId=await db.save(null,null,'Corrected copy · '+String(source.site).slice(0,75),'Site correction '+id,0,copy);
  await db.run('INSERT INTO site_corrections(id,source_sha,image_id,details) VALUES(?,?,?,?)',id,sha,imageId,JSON.stringify(details));
  res.status(201).json({id,imageId,...details});
 });
}
module.exports={init,install,renderCorrection,EDITING_INSTRUCTIONS};
