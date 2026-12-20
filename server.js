const express=require('express'), multer=require('multer'), cookieParser=require('cookie-parser');
const {DatabaseSync}=require('node:sqlite'), crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const sharp=require('sharp');
const {editImage,recognize}=require('./editor');
const dir=process.env.DATA_DIR || path.join(__dirname,'data');
fs.mkdirSync(dir,{recursive:true});
const db=new DatabaseSync(path.join(dir,'studio.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS images(id INTEGER PRIMARY KEY, root_id INTEGER, parent_id INTEGER, label TEXT NOT NULL, prompt TEXT NOT NULL, created TEXT NOT NULL, user_id INTEGER REFERENCES users(id), bytes BLOB NOT NULL);`);

db.exec("CREATE TABLE IF NOT EXISTS edits(image_id INTEGER PRIMARY KEY REFERENCES images(id), old_text TEXT, new_text TEXT); CREATE TABLE IF NOT EXISTS scans(image_id INTEGER PRIMARY KEY REFERENCES images(id), words TEXT);");
const scans=new Map();
async function scan(row){
  const saved=db.prepare('SELECT words FROM scans WHERE image_id=?').get(row.id);
  if(saved){
    const cached=JSON.parse(saved.words);
    if(cached.version===2)return cached.lines;
  }
  if(!scans.has(row.id)){
    if(scans.size>=4)throw Error('Scanner busy. Try again shortly.');
    scans.set(row.id,recognize(Buffer.from(row.bytes)).then(lines=>{
      db.prepare('INSERT OR REPLACE INTO scans VALUES(?,?)').run(row.id,JSON.stringify({version:2,lines}));
      return lines;
    }).finally(()=>scans.delete(row.id)));
  }
  return scans.get(row.id);
}
const hashPassword=p=>{const salt=crypto.randomBytes(16).toString('hex');return salt+':'+crypto.scryptSync(p,salt,64).toString('hex');};
function verify(p,h){try{const [s,k]=h.split(':');return crypto.timingSafeEqual(Buffer.from(k,'hex'),crypto.scryptSync(p,s,64));}catch{return false;}}
const digest=t=>crypto.createHash('sha256').update(t).digest('hex');
const prod=process.env.NODE_ENV==='production';
if (!db.prepare('SELECT id FROM users LIMIT 1').get()) {
  const password=process.env.ADMIN_PASSWORD || (!prod ? 'studio-admin-123' : '');
  if(password.length<12) throw new Error('Set ADMIN_PASSWORD to at least 12 characters for initial setup.');
  db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run(process.env.ADMIN_USERNAME||'admin',hashPassword(password),'admin');
}
if(prod && db.prepare("SELECT password FROM users WHERE role='admin'").all().some(u=>verify('studio-admin-123',u.password)))throw Error('Use a fresh production database and a unique password.');
const adminId=db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get().id;
async function seed(){
  if(prod)return;
  if(db.prepare('SELECT id FROM images LIMIT 1').get()) return;
  const svg=fs.readFileSync(path.join(__dirname,'public','sample.svg'));
  const bytes=await sharp(svg).png().toBuffer();
  const result=db.prepare('INSERT INTO images(root_id,parent_id,label,prompt,created,user_id,bytes) VALUES(NULL,NULL,?,?,?,?,?)')
    .run('Summer market poster','Original upload',new Date().toISOString(),adminId,bytes);
  db.prepare('UPDATE images SET root_id=id WHERE id=?').run(result.lastInsertRowid);
}
const app=express();
app.disable('x-powered-by');
app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');next();});
app.use(express.json({limit:'16kb'}));app.use(cookieParser());
app.use('/api',(req,res,next)=>{
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('origin');
    if(!origin) return res.status(403).json({error:'Origin required.'});
    try {if(new URL(origin).host!==req.get('host')) return res.status(403).json({error:'Invalid origin.'});}
    catch{return res.status(403).json({error:'Invalid origin.'});}
  }
  res.setHeader('Cache-Control','no-store');next();
});
app.use('/api',(req,res,next)=>{
  const token=req.cookies.studio_session;
  if(token) req.user=db.prepare('SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(digest(token),Date.now());
  next();
});
const auth=(req,res,next)=>req.user?next():res.status(401).json({error:'Please sign in.'});
const admin=(req,res,next)=>req.user?.role==='admin'?next():res.status(403).json({error:'Admin access required.'});
const attempts=new Map();
app.post('/api/login',(req,res)=>{
  const key=req.ip, now=Date.now(), a=attempts.get(key)||{count:0,until:now+60000};
  if(a.until<now){a.count=0;a.until=now+60000;}
  if(a.count>=10)return res.status(429).json({error:'Too many attempts. Try again in a minute.'});
  a.count++;attempts.set(key,a);
  const {username,password}=req.body||{};
  if(typeof username!=='string'||typeof password!=='string'||password.length>256) return res.status(400).json({error:'Invalid credentials.'});
  const u=db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if(!u||!verify(password,u.password))return res.status(401).json({error:'Invalid username or password.'});
  attempts.delete(key);
  const token=crypto.randomBytes(32).toString('hex'), expires=now+8*3600000;
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),u.id,expires);
  res.cookie('studio_session',token,{httpOnly:true,sameSite:'strict',secure:prod,maxAge:8*3600000,path:'/'});
  res.json({id:u.id,username:u.username,role:u.role});
});
app.get('/api/me',auth,(req,res)=>res.json(req.user));
app.post('/api/logout',auth,(req,res)=>{db.prepare('DELETE FROM sessions WHERE token=?').run(digest(req.cookies.studio_session));res.clearCookie('studio_session',{path:'/'});res.json({ok:true});});
app.post('/api/users',auth,admin,(req,res)=>{
  const {username,password}=req.body||{};
  if(typeof username!=='string'||!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)||typeof password!=='string'||password.length<12||password.length>256)
    return res.status(400).json({error:'Use a 3–40 character username and a password of at least 12 characters.'});
  try{db.prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)').run(username,hashPassword(password),req.body.role==='viewer'?'viewer':'editor');res.json({ok:true});}
  catch{return res.status(409).json({error:'Username already exists.'});}
});
const fields='i.id,i.root_id,i.parent_id,i.label,i.prompt,i.created,u.username,e.old_text,e.new_text';
app.get('/api/images',auth,(req,res)=>res.json(db.prepare(`SELECT ${fields} FROM images i JOIN users u ON u.id=i.user_id LEFT JOIN edits e ON e.image_id=i.id ORDER BY i.id DESC`).all()));
app.get('/api/images/:id/text',auth,async(req,res)=>{
  const row=db.prepare('SELECT id,bytes FROM images WHERE id=?').get(req.params.id);
  if(!row)return res.status(404).json({error:'Image missing.'});
  const lines=await scan(row);
  res.json(lines.filter(line=>line.some(w=>w.confidence>60&&w.text.length>1)).map(line=>line.map(w=>w.text).join(' ')));
});
app.get('/api/images/:id/content',auth,async(req,res)=>{
  const row=db.prepare('SELECT bytes FROM images WHERE id=?').get(req.params.id);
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
    const r=db.prepare('INSERT INTO images(root_id,parent_id,label,prompt,created,user_id,bytes) VALUES(NULL,NULL,?,?,?,?,?)').run(label,'Original upload',new Date().toISOString(),req.user.id,bytes);
    db.prepare('UPDATE images SET root_id=id WHERE id=?').run(r.lastInsertRowid);
    res.json({id:Number(r.lastInsertRowid)});
  }catch{return res.status(400).json({error:'Upload a valid PNG, JPEG or WebP under 20 megapixels.'});}
});
const {clothingRequest,recolor}=require('./clothes');
let busy=false,preview=null;
app.get('/api/preview/:token',auth,(req,res)=>{
  if(!preview||preview.token!==req.params.token||preview.user!==req.user.id||preview.expires<Date.now())return res.sendStatus(404);
  res.type('png').send(preview.result.buffer);
});
app.post('/api/edit',auth,async(req,res)=>{
  if(!['admin','editor'].includes(req.user.role))return res.status(403).json({error:'View-only access.'});
  const {id,prompt}=req.body||{};
  if(!Number.isSafeInteger(id)||typeof prompt!=='string'||prompt.length<3||prompt.length>500)return res.status(400).json({error:'Select an image and enter a prompt (up to 500 characters).'});
  const row=db.prepare('SELECT * FROM images WHERE id=?').get(id);
  if(!row)return res.status(404).json({error:'Image not found.'});
  if(busy)return res.status(429).json({error:'Another edit is running. Please try again shortly.'});
  busy=true;
  try{
    const garment=clothingRequest(prompt);
    let result;
    if(garment){
      if(!req.body.token){
        result=await recolor(Buffer.from(row.bytes),garment,req.body.focus);
        const token=crypto.randomUUID();
        preview={token,user:req.user.id,id,prompt,result,expires:Date.now()+300000};
        setTimeout(()=>{if(preview?.token===token)preview=null},300000).unref();
        return res.json({token,from:result.from,to:result.to});
      }
      if(!preview||preview.token!==req.body.token||preview.user!==req.user.id||preview.id!==id||preview.prompt!==prompt||preview.expires<Date.now())throw Error('Preview expired. Please try again.');
      result=preview.result;
      preview=null;
    }else result=await editImage(Buffer.from(row.bytes),prompt,await scan(row));
    db.exec('BEGIN');
    const r=db.prepare('INSERT INTO images(root_id,parent_id,label,prompt,created,user_id,bytes) VALUES(?,?,?,?,?,?,?)')
      .run(row.root_id,id,row.label,prompt,new Date().toISOString(),req.user.id,result.buffer);
    db.prepare('INSERT INTO edits VALUES(?,?,?)').run(r.lastInsertRowid,result.from,result.to);
    db.exec('COMMIT');
    res.json({id:Number(r.lastInsertRowid),from:result.from,to:result.to});
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');res.status(422).json({error:e.message||'Edit failed.'});}
  finally{busy=false;}
});
app.use(express.static(path.join(__dirname,'public')));
app.use((err,req,res,next)=>{console.error(err.message);res.status(400).json({error:'Request could not be processed.'});});
seed().then(()=>app.listen(process.env.PORT||3000,prod?'0.0.0.0':'127.0.0.1',()=>console.log('Studio listening on '+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1);});
