const express=require('express'),fs=require('node:fs/promises'),path=require('node:path'),sharp=require('sharp'),crypto=require('node:crypto');
const root=path.join(process.env.USERPROFILE,'OneDrive');
const catalog=require('./v6-photo-catalog.json');
const byId=new Map(catalog.map(r=>[r.id,r]));
const {ZipFile}=require('yazl');
const site='AMRATIYA - BALAJI TALAB';
const cache=new Map();
let previews=new Map(),pending;
async function files(dir){
 const out=[];
 for(const ent of await fs.readdir(dir,{withFileTypes:true})){
  const file=path.join(dir,ent.name);
  if(ent.isDirectory())out.push(...await files(file));
  else if(ent.isFile()&&/\.(jpg|jpeg|png|webp)$/i.test(file)){
   const s=await fs.stat(file);
   out.push({file,name:ent.name,key:crypto.createHash('sha256').update(file+'|'+s.size+'|'+s.mtimeMs).digest('hex')});
  }
 }
 return out;
}
async function fingerprint(f){
 if(cache.has(f.key))return cache.get(f.key);
 try{
 const p=await sharp(f.file).rotate().resize(36,36,{fit:'fill'}).removeAlpha().greyscale().raw().toBuffer();
 const v=p.subarray(36,36*28),avg=v.reduce((s,x)=>s+x,0)/v.length;
 const sd=Math.sqrt(v.reduce((s,x)=>s+(x-avg)**2,0)/v.length);
 if(sd<6)return null;
 const vector=Float32Array.from(v,x=>(x-avg)/sd);
 cache.set(f.key,vector);return vector;
 }catch{return null}
}
async function inventory(){
 const originals=await files(path.join(root,'Original images'));
 const copies=await files(path.join(root,'copy_images'));
 const active=new Set([...originals,...copies].map(f=>f.key));
 for(const k of cache.keys())if(!active.has(k))cache.delete(k);
 const refs=[],paths=new Map(),rows=[],seen=new Map();
 for(const f of originals){
  const id=f.name.match(/^(\d+)_/)?.[1],record=byId.get(id);
  if(!record)continue;
  const v=await fingerprint(f);
  if(v)refs.push({v,record,name:f.name});
 }
 for(const f of copies){
  const v=await fingerprint(f);
  const best=v?refs.map(ref=>({ref,d:v.reduce((s,x,i)=>s+(x-ref.v[i])**2,0)/v.length})).sort((a,b)=>a.d-b.d):[];
  const match=best.length&&best[0].d<.13&&(!best[1]||best[1].d>best[0].d*1.6+.018)?best[0].ref:null;
  const r=match?.record;
  if(r)seen.set(r.id,(seen.get(r.id)||0)+1);
  paths.set(f.key,f.file);
  rows.push({key:f.key,copy:f.name,original:match?.name,id:r?.id,activity:r?.activity,block:r?.block,site:r?.site,when:r?r.plannedDate+' '+r.plannedTime:'',status:r?'Visual match':'Needs review'});
 }
 for(const r of rows)if(seen.get(r.id)>1)r.status='Multiple copies';
 const sites=new Set(refs.map(f=>JSON.stringify([f.record.block,f.record.site])));
 sites.add(JSON.stringify(['Hurda',site]));
 for(const r of catalog)if(sites.has(JSON.stringify([r.block,r.site]))&&!seen.has(r.id)){
  rows.push({id:r.id,activity:r.activity,block:r.block,site:r.site,when:r.plannedDate+' '+r.plannedTime,original:refs.find(f=>f.record.id===r.id)?.name,status:'No confirmed copy'});
 }
 previews=paths;
 return rows.sort((a,b)=>(a.when||'z').localeCompare(b.when||'z'));
}
const app=express();
app.use((req,res,next)=>{
 if(!/^(localhost|127\.0\.0\.1):3006$/.test(req.get('host')||''))return res.sendStatus(403);
 res.set({'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'});
 next();
});
app.get('/',(req,res)=>res.sendFile(path.join(__dirname,'planning-gallery.html')));
function snapshot(){
 pending??=inventory().finally(()=>pending=null);
 return pending;
}
app.get('/copies',async(req,res)=>{
 try{res.json(await snapshot())}
 catch{res.status(503).json({error:'Check that both OneDrive folders are available on this PC.'})}
});
const safe=s=>String(s||'Unassigned').replace(/[^\p{L}\p{N} _.-]/gu,'_').replace(/^[. ]+|[. ]+$/g,'')||'Unassigned';
app.get('/gallery.zip',async(req,res)=>{
 try{
  const {block,site,activity}=req.query;
  const rows=(await snapshot()).filter(r=>(!block||block===r.block)&&(!site||site===r.site)&&(!activity||activity===r.activity));
  const paths=previews;
  if(!rows.length)return res.status(404).send('No records for these filters.');
  const zip=new ZipFile(),used=new Set(),report=['Block,Site,Record,Activity,Review status,Reference name,Export path'];
  res.attachment('Edited-Work-'+safe(site||block||'All')+'.zip');
  zip.outputStream.on('error',()=>res.destroy()).pipe(res);
  for(const r of rows){
   if(res.destroyed)return;
   let entry='',status=r.status;
   if(r.key){
    const folder='Edited Work/'+safe(r.block)+'/'+safe(r.site)+'/';
    const name=r.original||('Review-'+r.key.slice(0,16)+'.jpg');
    let n=1;
    entry=folder+name;
    while(used.has(entry.toLowerCase()))entry=folder+'Version '+(++n)+'/'+name;
    used.add(entry.toLowerCase());
    try{
     const image=sharp(paths.get(r.key)).autoOrient();
     const meta=await image.metadata(),width=meta.autoOrient?.width||meta.width;
     const size=Math.min(42,Math.max(12,Math.floor(width/38)));
     const label=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+(size*9)+'" height="'+(size*2)+'"><rect width="100%" height="100%" fill="#162540" opacity=".92"/><text x="'+size*.5+'" y="'+size*1.33+'" font-family="sans-serif" font-size="'+size+'" font-weight="bold" fill="white">EDITED WORK</text></svg>');
     image.composite([{input:label,gravity:'northeast'}]);
     const output=/\.png$/i.test(name)?image.png():/\.webp$/i.test(name)?image.webp({quality:95}):image.jpeg({quality:95});
     zip.addBuffer(await output.toBuffer(),entry,{compress:false});
    }catch{status='Unable to export copy';entry='';}
   }
   report.push([r.block,r.site,r.id,r.activity,status,r.original,entry].map(s=>'"'+String(s||'').replace(/"/g,'""')+'"').join(','));
  }
  zip.addBuffer(Buffer.from('\ufeff'+report.join('\r\n')),'Review.csv');
  zip.end();
 }catch{if(res.headersSent)res.destroy();else res.status(503).send('Unable to prepare gallery archive.');}
});
app.get('/preview/:key',async(req,res)=>{
 const file=previews.get(req.params.key);
 if(!file)return res.sendStatus(404);
 try{res.type('jpeg').send(await sharp(file).rotate().resize({width:req.query.large?1500:420,withoutEnlargement:true}).jpeg({quality:90}).toBuffer())}
 catch{res.sendStatus(422)}
});
app.listen(3006,'127.0.0.1',()=>console.log('Planning Gallery http://localhost:3006'));
