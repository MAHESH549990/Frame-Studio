const {archive}=require('./project-archive'),crypto=require('crypto'),Zip=require('adm-zip');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
module.exports=function(app,dir,db){
 if(db.local)return;
 const store=archive(dir,db);
 app.get('/api/cloud-duplicates/photo/:sha',async(req,res)=>{
  try{
   const bytes=await store.read(req.params.sha);
   const format=(await require('sharp')(bytes).metadata()).format;
   if(!['jpeg','png','webp'].includes(format))return res.sendStatus(415);
   res.type('image/'+format).set('Cache-Control','private, max-age=3600').send(bytes);
  }catch{res.sendStatus(404)}
 });
 app.get('/api/cloud-duplicates',async(req,res)=>{
  try{
   const grouped=new Map();for(const r of await store.rows())if(r.sha){if(!grouped.has(r.sha))grouped.set(r.sha,[]);grouped.get(r.sha).push(r)}
   const groups=[...grouped].filter(([_,r])=>new Set(r.map(x=>(x.block+'|'+x.site).toLowerCase())).size>1).map(([hash,r])=>({sha:hash,records:r.map(x=>({block:x.block,site:x.site,activity:x.activity,id:x.id}))}));
   res.json({groups});
  }catch(e){res.status(503).json({error:'Project photos are not available yet.'})}
 });
 const upload=require('multer')({limits:{fileSize:40*1024*1024,files:1}}).single('source');
 app.post('/api/cloud-duplicates/check',upload,async(req,res)=>{
  try{
   if(!req.file)throw Error('Choose a ZIP.');
   const entries=new Zip(req.file.buffer).getEntries().filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
   if(entries.length>500||entries.reduce((s,e)=>s+e.header.size,0)>100*1024*1024)throw Error('ZIP exceeds the photo or expanded size limit.');
   const known=new Map();for(const r of await store.rows())if(r.sha){if(!known.has(r.sha))known.set(r.sha,[]);known.get(r.sha).push({block:r.block,site:r.site,activity:r.activity,id:r.id})}
   const groups=[];for(const e of entries){const h=sha(e.getData()),records=known.get(h);if(records)groups.push({sha:h,file:e.entryName,records})}
   res.json({groups,checked:entries.length});
  }catch(e){res.status(400).json({error:e.message})}
 });
 app.get('/site-audit.html',(req,res)=>res.sendFile(require('path').join(__dirname,'public','cloud-audit.html')));
};
