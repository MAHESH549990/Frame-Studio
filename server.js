const express=require('express'), multer=require('multer'), cookieParser=require('cookie-parser');
const crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const sharp=require('sharp');
if(process.env.RENDER){sharp.cache(false);sharp.concurrency(1);}
const {editImage,recognize}=require('./editor');
const dir=process.env.DATA_DIR || path.join(__dirname,'data');
const db=require('./storage');
async function start(){
await db.init(dir);
const scans=new Map();
const scanVersion=3;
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
const hashPassword=p=>{const salt=crypto.randomBytes(16).toString('hex');return salt+':'+crypto.scryptSync(p,salt,64).toString('hex');};
function verify(p,h){try{const [s,k]=h.split(':');return crypto.timingSafeEqual(Buffer.from(k,'hex'),crypto.scryptSync(p,s,64));}catch{return false;}}
const digest=t=>crypto.createHash('sha256').update(t).digest('hex');
const prod=process.env.NODE_ENV==='production';
if (!await db.get('SELECT id FROM users LIMIT 1')) {
  const password=process.env.ADMIN_PASSWORD || (!prod ? 'studio-admin-123' : '');
  if(password.length<12) throw new Error('Set ADMIN_PASSWORD to at least 12 characters for initial setup.');
  await db.run('INSERT INTO users(username,password,role) VALUES(?,?,?)',process.env.ADMIN_USERNAME||'admin',hashPassword(password),'admin');
}
if(prod && (await db.all("SELECT password FROM users WHERE role='admin'")).some(u=>verify('studio-admin-123',u.password)))throw Error('Use a fresh production database and a unique password.');
const adminId=(await db.get("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1")).id;
async function seed(){
  if(prod||!db.local)return;
  if(await db.get('SELECT id FROM images LIMIT 1')) return;
  const svg=fs.readFileSync(path.join(__dirname,'public','sample.svg'));
  const bytes=await sharp(svg).png().toBuffer();
  await db.save(null,null,'Summer market poster','Original upload',adminId,bytes);
}
const app=express();
app.disable('x-powered-by');
app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');next();});
app.use(express.json({limit:'256kb'}));app.use(cookieParser());
app.use('/api',async(req,res,next)=>{
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('origin');
    if(!origin) return res.status(403).json({error:'Origin required.'});
    try {if(new URL(origin).host!==req.get('host')) return res.status(403).json({error:'Invalid origin.'});}
    catch{return res.status(403).json({error:'Invalid origin.'});}
  }
  res.setHeader('Cache-Control','no-store');next();
});
app.use('/api',async(req,res,next)=>{
  const token=req.cookies.studio_session;
  if(token) req.user=await db.get('SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',digest(token),Date.now());
  next();
});
const auth=(req,res,next)=>req.user?next():res.status(401).json({error:'Please sign in.'});
const admin=(req,res,next)=>req.user?.role==='admin'?next():res.status(403).json({error:'Admin access required.'});
const attempts=new Map();
app.post('/api/login',async(req,res)=>{
  const key=req.ip, now=Date.now(), a=attempts.get(key)||{count:0,until:now+60000};
  if(a.until<now){a.count=0;a.until=now+60000;}
  if(a.count>=10)return res.status(429).json({error:'Too many attempts. Try again in a minute.'});
  a.count++;attempts.set(key,a);
  const {username,password}=req.body||{};
  if(typeof username!=='string'||typeof password!=='string'||password.length>256) return res.status(400).json({error:'Invalid credentials.'});
  const u=await db.get('SELECT * FROM users WHERE username=?',username);
  if(!u||!verify(password,u.password))return res.status(401).json({error:'Invalid username or password.'});
  attempts.delete(key);
  const token=crypto.randomBytes(32).toString('hex'), expires=now+8*3600000;
  await db.run('DELETE FROM sessions WHERE expires<?',now);
  await db.run('INSERT INTO sessions VALUES(?,?,?)',digest(token),u.id,expires);
  res.cookie('studio_session',token,{httpOnly:true,sameSite:'strict',secure:prod,maxAge:8*3600000,path:'/'});
  res.json({id:u.id,username:u.username,role:u.role});
});
app.get('/api/me',auth,async(req,res)=>res.json(req.user));
app.post('/api/logout',auth,async(req,res)=>{await db.run('DELETE FROM sessions WHERE token=?',digest(req.cookies.studio_session));res.clearCookie('studio_session',{path:'/'});res.json({ok:true});});
app.post('/api/users',auth,admin,async(req,res)=>{
  const {username,password}=req.body||{};
  if(typeof username!=='string'||!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)||typeof password!=='string'||password.length<12||password.length>256)
    return res.status(400).json({error:'Use a 3–40 character username and a password of at least 12 characters.'});
  try{await db.run('INSERT INTO users(username,password,role) VALUES(?,?,?)',username,hashPassword(password),req.body.role==='viewer'?'viewer':'editor');res.json({ok:true});}
  catch{return res.status(409).json({error:'Username already exists.'});}
});
const fields='i.id,i.root_id,i.parent_id,i.label,i.prompt,i.created,u.username,e.old_text,e.new_text';
app.get('/api/images',auth,async(req,res)=>res.json(await db.all(`SELECT ${fields} FROM images i JOIN users u ON u.id=i.user_id LEFT JOIN edits e ON e.image_id=i.id ORDER BY i.id DESC`)));
async function readText(req,res){
  const deep=req.method==='POST';
  if(deep&&req.user.role==='viewer')return res.sendStatus(403);
  const cached=await cachedLines(req.params.id,deep);
  if(!cached&&req.query.cached==='1')return res.json(null);
  const row=!cached&&await db.image('SELECT id,created,bytes FROM images WHERE id=?',req.params.id);
  if(!cached&&!row)return res.status(404).json({error:'Image missing.'});
  const lines=cached||await scan(row,deep);
  res.json(lines.filter(line=>line.some(w=>w.confidence>=35&&/[\p{L}\p{N}]/u.test(w.text))).map(line=>line.map(w=>w.text).join(' ')));
}
app.get('/api/images/:id/text',auth,readText);
app.post('/api/images/:id/rescan',auth,readText);
app.delete('/api/images/:id',auth,admin,async(req,res)=>{
  const id=Number(req.params.id);
  const {root,expected}=req.body||{};
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(root)||root<1||!Array.isArray(expected)||!expected.length)
    return res.status(400).json({error:'Confirm the image and versions first.'});
  if(!await db.remove(root,id,expected))return res.status(409).json({error:'History changed or another edit depends on this version. Refresh and check the history.'});
  if(preview&&expected.some(e=>e.id===preview.id))preview=null;
  res.json({deleted:expected.length});
});
app.get('/api/images/:id/content',auth,async(req,res)=>{
  if(!db.local&&req.query.thumb==='1'){const row=await db.get('SELECT thumb FROM images WHERE id=?',req.params.id);return row?res.type('webp').send(row.thumb):res.sendStatus(404);}
  const row=await db.image('SELECT bytes FROM images WHERE id=?',req.params.id);
  if(!row)return res.sendStatus(404);
  if(req.query.thumb==='1')return res.type('webp').send(await sharp(Buffer.from(row.bytes)).resize(160,110,{fit:'inside'}).webp().toBuffer());
  res.type('png').send(Buffer.from(row.bytes));
});
const upload=multer({limits:{fileSize:12*1024*1024,files:1}});
app.post('/api/images',auth,admin,upload.single('image'),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose an image.'});
  try{
    const meta=await sharp(req.file.buffer,{limitInputPixels:20000000}).metadata();
    if(!['png','jpeg','webp'].includes(meta.format))throw new Error();
    const bytes=await sharp(req.file.buffer,{limitInputPixels:20000000}).rotate().png().toBuffer();
    const label=String(req.body.label||req.file.originalname).slice(0,100);
    const id=await db.save(null,null,label,'Original upload',req.user.id,bytes);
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
app.get('/api/vision/object.task',auth,(req,res)=>res.sendFile(path.join(__dirname,'models','object.task'),{headers:{'Cache-Control':'private, max-age=604800'}}));
const maskUpload=multer({limits:{files:1,fileSize:1600*1600,fields:6,fieldSize:2048}}).single('mask');
let busy=false,preview=null;
app.get('/api/preview/:token',auth,async(req,res)=>{
  if(!preview||preview.token!==req.params.token||preview.user!==req.user.id||preview.expires<Date.now())return res.sendStatus(404);
  res.type('png').send(preview.result.buffer);
});
app.post('/api/edit',auth,maskUpload,async(req,res)=>{
  if(!['admin','editor'].includes(req.user.role))return res.status(403).json({error:'View-only access.'});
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
        if(process.env.RENDER&&!scans.size)await require('./editor').closeOcr();
        result=req.file?await recolorObject(row.bytes,req.file.buffer,Number(req.body.width),Number(req.body.height),req.body.hex,'Selected object')
          :await recolor(Buffer.from(row.bytes),garment,req.body.focus);
        const token=crypto.randomUUID();
        preview={token,user:req.user.id,id,prompt,result,expires:Date.now()+300000};
        setTimeout(()=>{if(preview?.token===token)preview=null},300000).unref();
        return res.json({token,from:result.from,to:result.to});
      }
      if(!preview||preview.token!==req.body.token||preview.user!==req.user.id||preview.id!==id||preview.prompt!==prompt||preview.expires<Date.now())throw Error('Preview expired. Please try again.');
      result=preview.result;
      preview=null;
    }else{
      const hints=await browserLines(row,req.body.lines);
      const aligned=row.root_id!==id&&(await cachedLines(row.root_id)||await browserLines(row,req.body.originalLines));
      const root=aligned&&await db.image('SELECT id,created,bytes FROM images WHERE id=?',row.root_id);
      const reference=root?{buffer:Buffer.from(root.bytes),lines:aligned}:null;
      result=await editImage(Buffer.from(row.bytes),prompt,hints||await scan(row),reference);
    }
    const saved=await db.save(row.root_id,id,row.label,prompt,req.user.id,result.buffer,result).catch(()=>{throw Error('Could not save image. Check storage and quota.')});
    res.json({id:saved,from:result.from,to:result.to});
  }catch(e){res.status(422).json({error:e.message||'Edit failed.'});}
  finally{busy=false;}
});
app.use(express.static(path.join(__dirname,'public')));
app.use((err,req,res,next)=>{console.error(err.code||err.name);res.status(400).json({error:'Request could not be processed.'});});
await seed().then(()=>app.listen(process.env.PORT||3000,prod?'0.0.0.0':'127.0.0.1',()=>console.log('Studio listening on '+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1);});

}
start().catch(e=>{console.error('Startup failed',e.code||e.name);process.exit(1)});
