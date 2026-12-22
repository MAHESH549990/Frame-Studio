const fs=require('node:fs'),path=require('node:path'),sharp=require('sharp');
const clean=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
function matches(c,r){
 if(!r||!/^([a-f0-9]{64})$/.test(r.sha||''))return false;
 try{
  const u=new URL(c.url);
  return u.protocol==='https:'&&u.hostname==='fmr.gdcgwms.com'&&!u.username&&!u.password&&
   clean(decodeURIComponent(u.pathname)).endsWith('/'+clean(r.file).replace(/^\/+/,''))&&
   !!r.file&&['block','site','activity'].every(k=>clean(c[k])===clean(r[k]));
 }catch{return false;}
}
function recordedTime(value){
 const s=String(value||'').trim();
 const m=s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/);
 if(!m)return null;
 const normal=m[1]+'T'+m[2]+':'+(m[3]||'00');
 const n=Date.parse(normal+'Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,19)===normal?normal:null;
}
function workbookTime(row){
 return recordedTime(String(row.plannedDate||'')+' '+String(row.plannedTime||''));
}
function compareRecords(a,b){
 const group=a.block.localeCompare(b.block)||a.site.localeCompare(b.site);
 if(group)return group;
 const x=workbookTime(a),y=workbookTime(b);
 if(!x||!y)return x?-1:y?1:a.id.localeCompare(b.id,undefined,{numeric:true});
 return x.localeCompare(y)||a.id.localeCompare(b.id,undefined,{numeric:true});
}
function rechargeWarnings(rows){
 const groups=new Map(), warnings=new Map();
 for(const r of rows){
  if(!r.block||!r.site||!r.structure)continue;
  const key=JSON.stringify([r.block,r.site,r.structure,r.shaft||''].map(clean));
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(r);
 }
 for(const group of groups.values()){
  const relevant=group.filter(r=>/shaft cleaning|filter media/i.test(r.activity)&&workbookTime(r));
  for(const r of group.filter(x=>/^recharge test$/i.test(x.activity))){
   const t=workbookTime(r);
   const later=relevant.find(e=>workbookTime(e)>t);
   if(!t){warnings.set(r.id,'Recharge sequence needs review. Workbook date or time is missing or invalid.');continue;}
   if(later)warnings.set(r.id,'Workbook time is before '+later.activity+' in the same structure. Confirm whether this is a before-work recharge test.');
   else if(relevant.some(e=>Date.parse(t+'Z')-Date.parse(workbookTime(e)+'Z')<7200000))
    warnings.set(r.id,'Workbook time is less than 2 hours after cleaning or filter media. Confirm whether this is an after-work recharge test and review the gap.');
   else if(!relevant.some(e=>/shaft cleaning/i.test(e.activity))||!relevant.some(e=>/filter media/i.test(e.activity)))
    warnings.set(r.id,'Recharge sequence needs review. Matching cleaning or filter media records and workbook times are missing.');
  }
 }
 return warnings;
}
function install(app,store,db){
 const remote=db&&!db.local;
 const file=path.join(__dirname,'v6-photo-catalog.json');
 let catalog=remote||!fs.existsSync(file)?[]:JSON.parse(fs.readFileSync(file,'utf8'));
 let warnings=rechargeWarnings(catalog);
 if(remote){
  app.post('/api/v6-import',require('express').raw({type:'application/octet-stream',limit:'2mb',inflate:false}),async(req,res)=>{
   if(!Buffer.isBuffer(req.body)||require('crypto').createHash('sha256').update(req.body).digest('hex')!=='c527ef1f61838f4d8b25f4f631ba4acf2925828984d032fc5a2634ab96abfb50')return res.sendStatus(403);
   await db.run('INSERT IGNORE INTO rwhs_project_index (project,body) VALUES (?,?)','RWHS-v6',req.body.toString('utf8'));
   res.sendStatus(201);
  });
  app.use('/api/v6-photos',async(req,res,next)=>{
   if(!catalog.length){
    try{
     const saved=await db.get('SELECT body FROM rwhs_project_index WHERE project=?','RWHS-v6');
     const rows=JSON.parse(saved.body);
     if(!Array.isArray(rows)||!rows.length)throw Error('Empty catalog');
     warnings=rechargeWarnings(rows);
     catalog=rows;
    }catch{return res.status(503).json({error:'V6 catalog unavailable.'});}
   }
   next();
  });
 }
 let matched=new Map(),expires=0;
 async function refresh(){
  if(Date.now()<expires)return matched;
  const byId=new Map((await store.rows()).map(r=>[String(r.id),r]));
  matched=new Map(catalog.map(c=>[c.id,matches(c,byId.get(c.id))?byId.get(c.id).sha:'']));
  expires=Date.now()+30000;return matched;
 }
 app.get('/api/v6-photos/options',async(req,res)=>{
  const blocks=[...new Set(catalog.map(r=>r.block))].sort();
  const sites=[...new Set(catalog.filter(r=>r.block===req.query.block).map(r=>r.site))].sort();
  const activities=[...new Set(catalog.filter(r=>r.block===req.query.block&&(!req.query.site||r.site===req.query.site)).map(r=>r.activity))].sort();
  res.json({blocks,sites,activities});
 });
 app.get('/api/v6-photos',async(req,res)=>{
  try{
   const hashes=await refresh();
   const rows=catalog.filter(r=>(!req.query.block||r.block===req.query.block)&&
    (!req.query.site||r.site===req.query.site)&&(!req.query.activity||r.activity===req.query.activity)&&
    (!req.query.id||r.id===req.query.id));
   rows.sort(compareRecords);
   const page=Math.max(0,Math.min(10000,Number.parseInt(req.query.page,10)||0));
   res.json({total:rows.length,page,records:rows.slice(page*30,page*30+30).map(r=>({...r,sequenceWarning:warnings.get(r.id)||'',preview:!!hashes.get(r.id)}))});
  }catch{res.status(503).json({error:'Photo archive unavailable.'});}
 });
 app.get('/api/v6-photos/:id/photo',async(req,res)=>{
  try{
   if(!/^\d+$/.test(req.params.id))return res.sendStatus(400);
   const sha=(await refresh()).get(req.params.id);
   if(!sha)return res.sendStatus(404);
   if(req.query.full==='1'){
    const b=await store.read(sha);const m=await sharp(b).metadata();
    return res.type('image/'+m.format).set('Cache-Control','private, max-age=3600').send(b);
   }
   const b=await store.read(sha,true);
   res.type('jpeg').set('Cache-Control','private, max-age=3600').send(b);
  }catch{res.sendStatus(404);}
 });
}
module.exports={install,matches,recordedTime,workbookTime,compareRecords,rechargeWarnings};
