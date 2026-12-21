const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const crypto=require('node:crypto');
const multer=require('multer');
const sharp=require('sharp');

module.exports=function auditRoutes(app,dir){
 const base='/api/site-audit',root=path.resolve(dir,'site-audit');
 const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
 const valid=id=>/^\d{8}-\d{6}$/.test(id);
 let worker;
 const queue=[],projects=new Map();
 const local=!process.env.RENDER&&!process.env.DB_HOST;
 async function startNext(){
  if(worker||!queue.length)return;
  const task=worker=queue.shift(),{input,project}=task;
  let result={state:'Failed',message:'Comparison interrupted. Check Python and audit dependencies.'};
  try{
   await fs.mkdir(root,{recursive:true});
   await fs.writeFile(path.join(root,'progress.json'),JSON.stringify({state:'Starting',updated:new Date().toISOString()}));
   const child=spawn(process.platform==='win32'?'python':'python3',[path.join(__dirname,task.script)],{
    cwd:__dirname,windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,DATA_DIR:path.resolve(dir),PYTHONUTF8:'1'}
   });
   child.stdin.on('error',()=>{});
   const done=new Promise(resolve=>{child.once('error',()=>resolve(1));child.once('close',resolve);});
   child.stdin.end(JSON.stringify(input)+'\n');
   const code=await done;
   const last=await json(path.join(root,'progress.json')).catch(()=>null);
   if(last?.state==='Failed'||(!code&&last?.state==='Complete'))result=last;
  }catch{}finally{
   if(input.path)await fs.unlink(input.path).catch(()=>{});
   if(result.state==='Failed')await fs.writeFile(path.join(root,'progress.json'),JSON.stringify(result)).catch(()=>{});
   if(project){
    projects.set(project,result);
    await fs.writeFile(path.join(root,'review-'+project+'.json'),JSON.stringify(result)).catch(()=>{});
   }
   worker=null;
   setTimeout(startNext,1050);
  }
 }
 function enqueue(task){
  if(task.project)projects.set(task.project,{state:'Queued'});
  queue.push(task);
  startNext();
 }
 function compareReview(project){
  if(!local||projects.get(project)?.state==='Queued')return;
  enqueue({script:'archive_compare.py',input:{project},project});
 }
 app.locals.compareReview=compareReview;
 app.locals.reviewPairs=async id=>{
  if(!local)return;
  const state=projects.get(id)||await json(path.join(root,'review-'+id+'.json')).catch(()=>null);
  if(state?.state==='Complete'&&valid(state.run))return fs.readFile(path.join(root,state.run,'cross-site.csv')).catch(()=>null);
 };
 app.use(base,(req,res,next)=>{
  if(process.env.RENDER||process.env.DB_HOST)return res.status(503).json({error:'Open this audit on the local workstation.'});
  next();
 });
 app.get(base,async(req,res)=>{
  await fs.mkdir(root,{recursive:true});
  const progress=await json(path.join(root,'progress.json')).catch(()=>null);
  const runs=[],labels={};
  for(const id of (await fs.readdir(root)).filter(valid).sort().reverse()){
   try{await fs.access(path.join(root,id,'report.json'));runs.push(id);labels[id]=(await json(path.join(root,id,'label.json')).catch(()=>null))?.label||'Portal';}catch{}
  }
  const settled=!progress||['Complete','Failed'].includes(progress.state);
  const state=worker&&settled?{state:'Starting'}:!worker&&!settled?{state:'Failed',message:'Previous check was interrupted. Run it again.'}:progress;
  res.json({progress:state,runs,labels,queued:queue.length});
 });
 app.post(base+'/sync',async(req,res)=>{
  const {username,password}=req.body||{};
  if(typeof username!=='string'||!username.trim()||typeof password!=='string'||!password||password.length>512)
   return res.status(400).json({error:'Enter your portal login.'});
  if(worker||queue.length)return res.status(409).json({error:'A scan is already running.'});
  enqueue({script:'site_audit.py',input:[username.trim(),password]});
  res.status(202).json({started:true});
 });
 const uploadSource=multer({dest:path.join(root,'incoming'),limits:{files:1,fields:0,fileSize:100*1024*1024}}).single('source');
 app.post(base+'/compare',uploadSource,async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a ZIP or PDF.'});
  const name=path.basename(req.file.originalname);
  if(!/\.(pdf|zip)$/i.test(name)||worker||queue.length){
   await fs.unlink(req.file.path).catch(()=>{});
   return res.status(400).json({error:worker||queue.length?'A scan is already running.':'Choose a ZIP or PDF.'});
  }
  enqueue({script:'archive_compare.py',input:{name,path:req.file.path}});
  res.status(202).json({started:true});
 });
 app.get(base+'/reviews/:id',async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.sendStatus(400);
  res.json(projects.get(id)||await json(path.join(root,'review-'+id+'.json')).catch(()=>({state:'Ready'})));
 });
 app.post(base+'/reviews/:id',async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.sendStatus(400);
  const row=await require('./storage').get('SELECT id FROM rwhs_projects WHERE id=?',id);
  if(!row)return res.sendStatus(404);
  compareReview(id);
  res.status(202).json({started:true});
 });
 app.get(base+'/workbook/status',async(req,res)=>{
  const ready=await fs.access(path.join(root,'workbook-audit.json')).then(()=>true,()=>false);
  res.json({ready});
 });
 app.get(base+'/workbook/report',async(req,res)=>{
  const report=await fs.readFile(path.join(root,'workbook-audit.json'),'utf8').catch(()=>null);
  if(!report)return res.sendStatus(404);
  const template=await fs.readFile(path.join(__dirname,'workbook-template.html'),'utf8');
  res.type('html').send(template.replace('/*DATA*/',()=>report.replaceAll('<','\\u003c')));
 });
 app.get(base+'/workbook/preview/:sha',async(req,res)=>{
  if(!/^[a-f0-9]{64}$/.test(req.params.sha))return res.sendStatus(404);
  res.sendFile(path.join(root,'previews',req.params.sha+'.jpg'));
 });
 app.use(base+'/:run',async(req,res,next)=>{
  if(!valid(req.params.run))return res.sendStatus(404);
  req.folder=path.join(root,req.params.run);
  try{req.report=await json(path.join(req.folder,'report.json'));}catch{return res.sendStatus(404);}
  next();
 });
 app.get(base+'/:run',async(req,res)=>{
  const notes=await fs.readFile(path.join(req.folder,'notes.jsonl'),'utf8').catch(()=> '');
  res.json({...req.report,notes:notes.trim()?notes.trim().split('\n').map(s=>JSON.parse(s)):[]});
 });
 app.get(base+'/:run/csv',(req,res)=>res.download(path.join(req.folder,'cross-site.csv'),'site-comparison-'+req.params.run+'.csv'));
 app.get(base+'/:run/photo/:index',async(req,res)=>{
  const record=req.report.records[req.params.index];
  if(!record||!/^[a-f0-9]{64}$/.test(record.sha))return res.sendStatus(404);
  if(req.query.preview==='1')return res.sendFile(path.join(root,'previews',record.sha+'.jpg'));
  const file=path.join(root,'originals',record.sha);
  const format=(await sharp(file).metadata()).format;
  if(!['jpeg','webp','png'].includes(format))return res.sendStatus(415);
  res.type('image/'+format).sendFile(file);
 });
 const upload=multer({limits:{fileSize:20*1024*1024,files:1,fields:4,fieldSize:5000}}).single('photo');
 app.post(base+'/:run/notes',upload,async(req,res)=>{
  const {index,note}=req.body||{};
  if(!/^\d+$/.test(index)||!req.report.records[index]||typeof note!=='string'||!note.trim()||note.length>1000)
   return res.status(400).json({error:'Select a record and add a source or correction note (up to 1,000 characters).'});
  const {other,decision}=req.body;
  if(decision&&(!['Verified match','Different photos','Needs review'].includes(decision)||!/^\d+$/.test(other)||
   !req.report.groups.some(g=>g.pairs.some(([a,b])=>a===Number(index)&&b===Number(other)||b===Number(index)&&a===Number(other)))))
   return res.status(400).json({error:'Choose a valid comparison pair.'});
  const entry={...(decision?{decision,other:Number(other)}:{}),index:Number(index),note:note.trim(),original:req.report.records[index].sha,user:'Local workspace',date:new Date().toISOString()};
  if(req.file){
   const bytes=req.file.buffer,photo=sharp(bytes,{limitInputPixels:40000000});
   const format=(await photo.metadata()).format;
   if(!['jpeg','webp','png'].includes(format))return res.status(400).json({error:'Use JPEG, PNG or WebP.'});
   await photo.resize(16,16).toBuffer();
   entry.attachment=crypto.createHash('sha256').update(bytes).digest('hex');
   entry.format=format;
   await fs.writeFile(path.join(req.folder,entry.attachment+'.evidence'),bytes,{flag:'wx'}).catch(err=>{if(err.code!=='EEXIST')throw err;});
  }
  await fs.appendFile(path.join(req.folder,'notes.jsonl'),JSON.stringify(entry)+'\n');
  res.json(entry);
 });
 app.get(base+'/:run/evidence/:sha',async(req,res)=>{
  if(!/^[a-f0-9]{64}$/.test(req.params.sha))return res.sendStatus(404);
  const file=path.join(req.folder,req.params.sha+'.evidence');
  const {format}=await sharp(file).metadata();
  res.type('image/'+format).sendFile(file);
 });
};
