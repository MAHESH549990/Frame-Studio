const express=require('express'), multer=require('multer');
const crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const sharp=require('sharp');
if(process.env.RENDER){sharp.cache(false);sharp.concurrency(1);}
const {editImage,recognize}=require('./editor');
const dir=process.env.DATA_DIR || path.join(__dirname,'data');
const db=require('./storage');
async function start(){
await db.init(dir);
await require('./site-corrections').init(db);
await require('./rwhs').init(db);
await require('./planner').init(db);
const {inspectText}=require('./inspect-text');
const scans=new Map();
const scanVersion=4;
async function cachedLines(id,deep=false){
 const saved=await db.get('SELECT words FROM scans WHERE image_id=?',id);
 if(!saved)return;
 const cache=JSON.parse(saved.words);
 if(cache.version===scanVersion&&(!deep||cache.deep))return cache.lines;
}
// Browser detections are untrusted, request-local hints. Never store them in
// another user's shared OCR cache or interpolate them into SQL or markup.
async function browserLines(row,hints){
 if(!Array.isArray(hints)||!hints.length||hints.length>250)return;
 const {width,height}=await sharp(row.bytes).metadata();
 let total=0;
 for(const line of hints){
   if(!Array.isArray(line)||!line.length||line.length>80||(total+=line.length)>1400)return;
   for(const word of line){
     if(!word||typeof word.text!=='string'||!word.text.trim()||word.text.length>180)return;
     const {x,y,w,h}=word;
     if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<1||h<1||x+w>width||y+h>height)return;
   }
 }
 return hints.map(line=>line.map(({x,y,w,h,text})=>({x,y,w,h,text})));
}
async function scan(row,deep=false){
  const saved=await cachedLines(row.id,deep);
  if(saved)return saved;
  if(deep&&scans.has(row.id)){
    await scans.get(row.id);
    return scan(row,true);
  }
  if(!scans.has(row.id)){
    if(scans.size>=4)throw Error('Scanner busy. Try again shortly.');
    scans.set(row.id,recognize(Buffer.from(row.bytes),deep).then(async lines=>{
      await db.cacheScan(row,JSON.stringify({version:scanVersion,deep,lines}));
      return lines;
    }).finally(()=>scans.delete(row.id)));
  }
  return scans.get(row.id);
}
const prod=process.env.NODE_ENV==='production';
async function seed(){
  if(prod||!db.local)return;
  if(await db.get('SELECT id FROM images LIMIT 1')) return;
  const svg=fs.readFileSync(path.join(__dirname,'public','sample.svg'));
  const bytes=await sharp(svg).png().toBuffer();
  await db.save(null,null,'Summer market poster','Original upload',0,bytes);
}
const app=express();
app.disable('x-powered-by');
// Only accept loopback and the configured deployment hostname.
const deploymentHost=String(process.env.RENDER_EXTERNAL_HOSTNAME||'').toLowerCase();
app.use((req,res,next)=>{
  const host=(req.get('host')||'').toLowerCase();
  if(!/^(localhost|127[.]0[.]0[.]1)(:[0-9]+)?$/.test(host)&&!(prod&&deploymentHost&&host===deploymentHost))return res.sendStatus(403);
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  next();
});
app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');next();});
app.use('/api/rwhs/projects/:id/review',express.json({limit:'2mb'}));
app.use(express.json({limit:'256kb'}));
app.use('/api',async(req,res,next)=>{
  if(req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('origin');
    if(!origin) return res.status(403).json({error:'Origin required.'});
    try {if(new URL(origin).host!==req.get('host')) return res.status(403).json({error:'Invalid origin.'});}
    catch{return res.status(403).json({error:'Invalid origin.'});}
  }
  res.setHeader('Cache-Control','no-store');next();
});
const fields="i.id,i.root_id,i.parent_id,i.label,i.prompt,i.created,COALESCE(u.username,'Local workspace') AS username,e.old_text,e.new_text";
app.get('/api/images',async(req,res)=>res.json(await db.all(`SELECT ${fields} FROM images i LEFT JOIN users u ON u.id=i.user_id LEFT JOIN edits e ON e.image_id=i.id ORDER BY i.id DESC`)));
// Never reuse the editor's unfiltered word cache for the Inspect panel.
const inspections=new Map(), pendingInspections=new Map();
async function readText(req,res){
  const deep=req.method==='POST';
  const item=await db.get('SELECT id,created FROM images WHERE id=?',req.params.id);
  if(!item)return res.status(404).json({error:'Image missing.'});
  const key=item.id+':'+item.created;
  const cached=inspections.get(key);
  if(cached && (!deep || cached.deep))return res.json(cached.lines);
  if(req.query.cached==='1')return res.json(null);
  const pending=pendingInspections.get(key);
  if(pending){
    const result=await pending;
    if(!deep || result.deep)return res.json(result.lines);
    return readText(req,res);
  }
  if(pendingInspections.size>=4)return res.status(503).json({error:'Scanner busy. Try again shortly.'});
  const job=(async()=>{
    const row=await db.image('SELECT id,created,bytes FROM images WHERE id=?',item.id);
    if(!row||row.created!==item.created)throw Error('Image changed during scan.');
    const lines=await inspectText(Buffer.from(row.bytes),deep);
    if(inspections.size>=64)inspections.delete(inspections.keys().next().value);
    const result={deep,lines};
    inspections.set(key,result);
    return result;
  })().finally(()=>pendingInspections.delete(key));
  pendingInspections.set(key,job);
  res.json((await job).lines);
}
app.get('/api/images/:id/text',readText);
app.post('/api/images/:id/rescan',readText);
app.delete('/api/images/:id',async(req,res)=>{
  const id=Number(req.params.id);
  const {root,expected}=req.body||{};
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(root)||root<1||!Array.isArray(expected)||!expected.length)
    return res.status(400).json({error:'Confirm the image and versions first.'});
  if(!await db.remove(root,id,expected))return res.status(409).json({error:'History changed or another edit depends on this version. Refresh and check the history.'});
  if(preview&&expected.some(e=>e.id===preview.id))preview=null;
  res.json({deleted:expected.length});
});
app.get('/api/images/:id/content',async(req,res)=>{
  if(!db.local&&req.query.thumb==='1'){const row=await db.get('SELECT thumb FROM images WHERE id=?',req.params.id);return row?res.type('webp').send(row.thumb):res.sendStatus(404);}
  const row=await db.image('SELECT bytes FROM images WHERE id=?',req.params.id);
  if(!row)return res.sendStatus(404);
  if(req.query.thumb==='1')return res.type('webp').send(await sharp(Buffer.from(row.bytes)).resize(160,110,{fit:'inside'}).webp().toBuffer());
  res.type('png').send(Buffer.from(row.bytes));
});
const upload=multer({limits:{fileSize:12*1024*1024,files:1}});
app.post('/api/images',upload.single('image'),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose an image.'});
  try{
    const meta=await sharp(req.file.buffer,{limitInputPixels:20000000}).metadata();
    if(!['png','jpeg','webp'].includes(meta.format))throw new Error();
    const bytes=await sharp(req.file.buffer,{limitInputPixels:20000000}).rotate().png().toBuffer();
    const label=String(req.body.label||req.file.originalname).slice(0,100);
    const id=await db.save(null,null,label,'Original upload',0,bytes);
    res.json({id});
  }catch(e){if(e.http_code||e.code)return res.status(503).json({error:'Storage unavailable. Check quota and connection.'});return res.status(400).json({error:'Upload a valid PNG, JPEG or WebP under 20 megapixels.'});}
});
const {clothingRequest,recolor,objectRequest,recolorObject}=require('./clothes');
const modules=path.join(__dirname,'node_modules');
const staticOptions={maxAge:'7d'};
app.use('/ocr/dist',express.static(path.join(modules,'tesseract.js','dist'),staticOptions));
app.use('/ocr/core',express.static(path.join(modules,'tesseract.js-core'),staticOptions));
for(const language of ['eng','hin']){
 const name=language+'.traineddata.gz';
 app.get('/ocr/lang/'+name,(req,res)=>res.sendFile(path.join(modules,'@tesseract.js-data',language,'4.0.0_best_int',name),staticOptions));
}
const vision=path.join(__dirname,'node_modules','@mediapipe','tasks-vision');
app.use('/vision/wasm',express.static(path.join(vision,'wasm'),{maxAge:'7d'}));
app.get('/vision/tasks.mjs',(req,res)=>res.sendFile(path.join(vision,'vision_bundle.mjs')));
app.get('/api/vision/object.task',(req,res)=>res.sendFile(path.join(__dirname,'models','object.task'),{headers:{'Cache-Control':'private, max-age=604800'}}));
const maskUpload=multer({limits:{files:1,fileSize:1600*1600,fields:6,fieldSize:2048}}).single('mask');
let busy=false,preview=null;
app.get('/api/preview/:token',async(req,res)=>{
  if(!preview||preview.token!==req.params.token||preview.expires<Date.now())return res.sendStatus(404);
  res.type('png').send(preview.result.buffer);
});
app.post('/api/edit',maskUpload,async(req,res)=>{
  const id=req.file?Number(req.body.id):req.body?.id;
  const prompt=req.body?.prompt;
  if(!Number.isSafeInteger(id)||typeof prompt!=='string'||prompt.length<3||prompt.length>500)return res.status(400).json({error:'Select an image and enter a prompt (up to 500 characters).'});
  if(!req.file&&!req.body.token){
    try{
      const object=objectRequest(prompt);
      if(object||req.body.objectTool===true)return res.json({selectObject:true,hex:object?.hex});
    }catch(e){return res.status(422).json({error:e.message});}
  }
  const row=await db.image('SELECT * FROM images WHERE id=?',id);
  if(!row)return res.status(404).json({error:'Image not found.'});
  if(busy)return res.status(429).json({error:'Another edit is running. Please try again shortly.'});
  busy=true;
  try{
    const garment=req.file||req.body.token?null:clothingRequest(prompt);
    let result;
    if(garment||req.file||req.body.token){
      if(!req.body.token){
        if(process.env.RENDER&&!scans.size&&!pendingInspections.size)await require('./editor').closeOcr();
        result=req.file?await recolorObject(row.bytes,req.file.buffer,Number(req.body.width),Number(req.body.height),req.body.hex,'Selected object')
          :await recolor(Buffer.from(row.bytes),garment,req.body.focus);
        const token=crypto.randomUUID();
        preview={token,id,prompt,result,expires:Date.now()+300000};
        setTimeout(()=>{if(preview?.token===token)preview=null},300000).unref();
        return res.json({token,from:result.from,to:result.to});
      }
      if(!preview||preview.token!==req.body.token||preview.id!==id||preview.prompt!==prompt||preview.expires<Date.now())throw Error('Preview expired. Please try again.');
      result=preview.result;
      preview=null;
    }else{
      // Browser OCR is useful for previews, but its text and coordinates can
      // differ from the stored photo. Verify against the stored pixels before
      // selecting any edit region.
      const detected=await scan(row,true);
      const aligned=row.root_id!==id&&await cachedLines(row.root_id);
      const root=aligned&&await db.image('SELECT id,created,bytes FROM images WHERE id=?',row.root_id);
      const reference=root?{buffer:Buffer.from(root.bytes),lines:aligned}:null;
      result=await editImage(Buffer.from(row.bytes),prompt,detected,reference);
    }
    const saved=await db.save(row.root_id,id,row.label,prompt,0,result.buffer,result).catch(()=>{throw Error('Could not save image. Check storage and quota.')});
    res.json({id:saved,from:result.from,to:result.to});
  }catch(e){res.status(422).json({error:e.message||'Edit failed.'});}
  finally{busy=false;}
});
require('./rwhs').routes(app,db);
require('./planner').routes(app,db);
require('./schedule-copies').routes(app,db);
if(!db.local)await require('./project-archive').init(db);
require('./site-zip').install(app,dir,db);
require('./site-corrections').install(app,dir,db);
require('./cloud-audit')(app,dir,db);
require('./site-audit')(app,dir);
require('./sequence-audit').install(app,require('./project-archive').archive(dir,db));
app.use(express.static(path.join(__dirname,'public')));
app.use((err,req,res,next)=>{console.error(err.code||err.name);res.status(400).json({error:'Request could not be processed.'});});
await seed().then(()=>app.listen(process.env.PORT || 3000, '0.0.0.0',()=>console.log('Studio listening on '+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1);});
}
start();
