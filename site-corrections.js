const sharp=require('sharp');
const {archive}=require('./project-archive');
const crypto=require('node:crypto');

// Deterministic editing instructions. No generative image service is invoked.
const EDITING_INSTRUCTIONS='Edit only the designated overlay area. Preserve all photographic content. Clearly label corrected timestamps and save a separate copy with its reason and history.';
const escapeXml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function validDate(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
}
async function renderCorrection(bytes,date,time){
 if(!validDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Enter a valid date and time.');
 const meta=await sharp(bytes,{limitInputPixels:40000000}).metadata();
 if(!['jpeg','png','webp'].includes(meta.format))throw Error('Unsupported photo.');
 // Auto-orient for display, then append a distinct area without painting over the photo.
 const image=await sharp(bytes,{limitInputPixels:40000000}).autoOrient().png().toBuffer({resolveWithObject:true});
 const width=Math.max(image.info.width,420),height=image.info.height,band=86;
 const caption=Buffer.from(`<svg width="${width}" height="${band}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#17324d"/><text x="16" y="30" font-family="DejaVu Sans,sans-serif" font-size="19" font-weight="bold" fill="#ffffff">Corrected Date &amp; Time</text><text x="16" y="62" font-family="DejaVu Sans,sans-serif" font-size="18" fill="#ffffff">${escapeXml(date+'  '+time)} · Planning copy</text></svg>`);
 return sharp({create:{width,height:height+band,channels:4,background:'#ffffff'}})
  .composite([{input:image.data,left:0,top:0},{input:caption,left:0,top:height}]).png().toBuffer();
}
async function init(db){
 await db.run('CREATE TABLE IF NOT EXISTS site_corrections (id VARCHAR(36) PRIMARY KEY, source_sha VARCHAR(64) NOT NULL, image_id BIGINT NOT NULL, details '+(db.local?'TEXT':'LONGTEXT')+' NOT NULL)');
}
function install(app,dir,db){
 const store=archive(dir,db),base='/api/site-corrections';
 const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 app.get(base+'/sources/:sha',async(req,res)=>{
  if(!validSha(req.params.sha))return res.sendStatus(400);
  const records=(await store.rows()).filter(r=>r.sha===req.params.sha).map(r=>({id:r.id,block:r.block,site:r.site,activity:r.activity,recorded:r.actual,planned:r.proposedStart}));
  res.json({records,instructions:EDITING_INSTRUCTIONS});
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
  const {sha,recordId,date,time,reason}=req.body||{};
  if(!validSha(sha)||typeof recordId!=='string'||!validDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||typeof reason!=='string'||!reason.trim()||reason.length>1000)
   return res.status(400).json({error:'Select a source and enter a valid date, time and correction reason.'});
  const source=(await store.rows()).find(r=>r.sha===sha&&String(r.id)===recordId);
  if(!source)return res.status(404).json({error:'Source mapping not found.'});
  const bytes=await store.read(sha);
  const copy=await renderCorrection(bytes,date,time);
  const id=crypto.randomUUID(),created=new Date().toISOString();
  const details={recordId,block:source.block,site:source.site,activity:source.activity,originalRecorded:source.actual||null,plannedDate:date,plannedTime:time,reason:reason.trim(),created,sourceSha:sha};
  const imageId=await db.save(null,null,'Corrected copy · '+String(source.site).slice(0,75),'Site correction '+id,0,copy);
  await db.run('INSERT INTO site_corrections(id,source_sha,image_id,details) VALUES(?,?,?,?)',id,sha,imageId,JSON.stringify(details));
  res.status(201).json({id,imageId,...details});
 });
}
module.exports={init,install,renderCorrection,EDITING_INSTRUCTIONS};
