const crypto=require('node:crypto');
const sharp=require('sharp');
const multer=require('multer');
const express=require('express');
const path=require('node:path');
const mysql=require('mysql2/promise');
const {DatabaseSync}=require('node:sqlite');
const {ZipFile}=require('yazl');
const port=Number(process.env.PORT||3010);
const token=process.env.GALLERY_TOKEN||'';
if(token.length<32)throw Error('GALLERY_TOKEN must have at least 32 characters');
const tokenHash=crypto.createHash('sha256').update(token).digest();
const uploadToken=process.env.GALLERY_UPLOAD_TOKEN||'';
if(uploadToken.length<32||uploadToken===token)throw Error('Set a separate GALLERY_UPLOAD_TOKEN with at least 32 characters');
const uploadHash=crypto.createHash('sha256').update(uploadToken).digest();
let pool,local;
async function initialize(){
 if(process.env.GALLERY_SQLITE){
  local=new DatabaseSync(process.env.GALLERY_SQLITE);
  local.exec('CREATE TABLE IF NOT EXISTS edited_work_review_20261222 (id TEXT PRIMARY KEY, filename TEXT NOT NULL, block TEXT NOT NULL, site TEXT NOT NULL, activity TEXT NOT NULL, record_id TEXT NOT NULL, bytes BLOB NOT NULL)');
  local.exec('CREATE TABLE IF NOT EXISTS edited_work_expected_20261222 (id TEXT PRIMARY KEY, block TEXT NOT NULL, site TEXT NOT NULL, activity TEXT NOT NULL, filename TEXT NOT NULL)');
 }else{
  for(const key of ['DB_HOST','DB_USER','DB_PASSWORD'])if(!process.env[key])throw Error('Missing '+key);
  pool=mysql.createPool({host:process.env.DB_HOST,port:4000,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME||'test',ssl:{rejectUnauthorized:true,verifyIdentity:true},connectionLimit:3});
  await pool.execute('CREATE TABLE IF NOT EXISTS edited_work_review_20261222 (id VARCHAR(64) PRIMARY KEY, filename VARCHAR(255) NOT NULL, block VARCHAR(150) NOT NULL, site VARCHAR(150) NOT NULL, activity VARCHAR(150) NOT NULL, record_id VARCHAR(30) NOT NULL, bytes LONGBLOB NOT NULL)');
  await pool.execute('CREATE TABLE IF NOT EXISTS edited_work_expected_20261222 (id VARCHAR(30) PRIMARY KEY, block VARCHAR(150) NOT NULL, site VARCHAR(150) NOT NULL, activity VARCHAR(150) NOT NULL, filename VARCHAR(255) NOT NULL)');
 }
}
const all=async sql=>local?local.prepare(sql).all():(await pool.execute(sql))[0];
const one=async(sql,id)=>local?local.prepare(sql).get(id):(await pool.execute(sql,[id]))[0][0];
async function save(row){
 if(local)return local.prepare('INSERT OR IGNORE INTO edited_work_review_20261222 VALUES(?,?,?,?,?,?,?)').run(...row);
 await pool.execute('INSERT IGNORE INTO edited_work_review_20261222 VALUES(?,?,?,?,?,?,?)',row);
}
function app(){
 const app=express();app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});next()});
 app.get('/',(req,res)=>res.sendFile(path.join(__dirname,'index.html')));
 app.get('/client.js',(req,res)=>res.sendFile(path.join(__dirname,'client.js')));
 app.get('/style.css',(req,res)=>res.sendFile(path.join(__dirname,'style.css')));
 app.use('/api',(req,res,next)=>{
  const provided=(req.get('authorization')||'').replace(/^Bearer /,'');
  if(!crypto.timingSafeEqual(crypto.createHash('sha256').update(provided).digest(),tokenHash))return res.sendStatus(401);
  next();
 });
 const requireUploadKey=(req,res,next)=>{
  const provided=req.get('x-upload-key')||'';
  if(!crypto.timingSafeEqual(crypto.createHash('sha256').update(provided).digest(),uploadHash))return res.sendStatus(403);
  next();
 };
 app.post('/api/expected',requireUploadKey,express.json({limit:'64kb'}),async(req,res)=>{
  try{
   const rows=req.body?.records;
   if(!Array.isArray(rows)||rows.length>1000)return res.sendStatus(400);
   for(const row of rows){
    if(!/^\d{1,20}$/.test(String(row.id))||['block','site','activity','filename'].some(k=>typeof row[k]!=='string'||!row[k].trim()||row[k].length>(k==='filename'?255:150)))return res.sendStatus(400);
   }
   for(const row of rows){
    const values=[row.id,row.block,row.site,row.activity,row.filename];
    if(local)local.prepare('INSERT OR IGNORE INTO edited_work_expected_20261222 VALUES(?,?,?,?,?)').run(...values);
    else await pool.execute('INSERT IGNORE INTO edited_work_expected_20261222 VALUES(?,?,?,?,?)',values);
   }
   res.json({received:rows.length});
  }catch{res.sendStatus(500)}
 });
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:12*1024*1024,files:1,fields:4,fieldSize:512}});
 app.post('/api/photos',requireUploadKey,upload.single('photo'),async(req,res)=>{
  try{
   if(!req.file)return res.status(400).json({error:'Choose an image.'});
   const meta=await sharp(req.file.buffer,{limitInputPixels:20000000}).metadata();
   if(!['jpeg','png','webp'].includes(meta.format))return res.status(400).json({error:'Unsupported image.'});
   const values=['block','site','activity'].map(k=>String(req.body[k]||'').trim().slice(0,150));
   if(values.some(v=>!v))return res.status(400).json({error:'Block, site and activity are required.'});
   const filename=path.basename(req.file.originalname).slice(0,255);
   const recordId=String(req.body.recordId||'').trim();
   if(recordId&&!/^\d{1,20}$/.test(recordId))return res.status(400).json({error:'Invalid record ID.'});
   if(recordId){
    const source=await one('SELECT block,site,activity FROM edited_work_expected_20261222 WHERE id=?',recordId);
    if(!source||[source.block,source.site,source.activity].some((v,i)=>v.toLowerCase()!==values[i].toLowerCase()))
     return res.status(400).json({error:'Record ID does not match block, site and activity in the workbook.'});
   }
   const image=await sharp(req.file.buffer).rotate().jpeg({quality:95}).toBuffer();
   if(image.length>8*1024*1024)return res.status(400).json({error:'Processed image exceeds the 8 MB storage limit.'});
   const id=crypto.createHash('sha256').update(image).update(JSON.stringify([filename,...values,recordId])).digest('hex');
   await save([id,filename,...values,recordId,image]);
   res.status(201).json({id});
  }catch{res.status(500).json({error:'Photo could not be saved.'})}
 });
 app.get('/api/photos',async(req,res)=>{
  try{res.json(await all('SELECT id,filename,block,site,activity,record_id FROM edited_work_review_20261222 ORDER BY block,site,activity,filename'))}catch{res.sendStatus(500)}
 });
 app.get('/api/missing',async(req,res)=>{
  try{
   const rows=await all('SELECT record_id FROM edited_work_review_20261222');
   const present=new Set(rows.map(r=>r.record_id).filter(Boolean));
   const catalog=await all('SELECT id,block,site,activity,filename FROM edited_work_expected_20261222');
   res.json(catalog.filter(r=>!present.has(r.id)));
  }catch{res.sendStatus(500)}
 });
 app.get('/api/archive',async(req,res)=>{
  try{
   const rows=await all('SELECT id,filename,block,site,activity,record_id FROM edited_work_review_20261222');
   const selected=rows.filter(r=>['block','site','activity'].every(k=>!req.query[k]||r[k]===req.query[k]));
   if(!selected.length)return res.status(404).send('No photos match.');
   const zip=new ZipFile(),used=new Set();
   res.attachment('Edited-Work.zip');
   zip.outputStream.on('error',()=>res.destroy()).pipe(res);
   for(const r of selected){
    const item=await one('SELECT bytes FROM edited_work_review_20261222 WHERE id=?',r.id);
    if(!item)throw Error('Image missing');
    const buf=await labelled(item.bytes);
    const clean=x=>String(x||'Unknown').replace(/[^\p{L}\p{N} ._-]/gu,'_').replace(/^\.+/,'')||'Unknown';
    const name=clean(r.filename.replace(/\.[^.]+$/,'')||r.id)+'.png';
    let entry='Edited Work/'+clean(r.block)+'/'+clean(r.site)+'/'+clean(r.activity)+'/'+name;
    if(used.has(entry.toLowerCase()))entry='Edited Work/'+clean(r.block)+'/'+clean(r.site)+'/'+clean(r.activity)+'/'+r.id.slice(0,12)+'-'+name;
    used.add(entry.toLowerCase());zip.addBuffer(buf,entry,{compress:false});
   }
   zip.addBuffer(Buffer.from('All images in this archive are edited planning copies. Verify each record independently.\n'),'Edited Work - Read Me.txt');
   zip.end();
  }catch{if(res.headersSent)res.destroy();else res.sendStatus(500)}
 });
 async function labelled(bytes){
  const image=sharp(bytes),meta=await image.metadata(),size=Math.max(12,Math.min(40,Math.floor(meta.width/38)));
  const badge=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+size*9+'" height="'+size*2+'"><rect width="100%" height="100%" fill="#162540"/><text x="8" y="'+size*1.3+'" fill="white" font-family="sans-serif" font-size="'+size+'">EDITED WORK</text></svg>');
  return image.composite([{input:badge,gravity:'northeast'}]).png().toBuffer();
 }
 app.get('/api/photos/:id',async(req,res)=>{
  if(!/^[0-9a-f]{64}$/.test(req.params.id))return res.sendStatus(400);
  try{
   const row=await one('SELECT bytes FROM edited_work_review_20261222 WHERE id=?',req.params.id);
   if(!row)return res.sendStatus(404);
   res.type('png').send(await labelled(row.bytes));
  }catch{res.sendStatus(500)}
 });
 app.use((err,req,res,next)=>res.status(400).json({error:'Invalid upload.'}));
 return app;
}
initialize().then(()=>app().listen(port,'0.0.0.0',()=>console.log('Edited Work service ready'))).catch(e=>{console.error(e.message);process.exit(1)});
