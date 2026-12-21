const path=require('node:path'),yazl=require('yazl');
const {Readable}=require('node:stream');
const {quote}=require('./review-export');
const clean=s=>String(s||'Unknown').replace(/[^a-zA-Z0-9 ()_-]/g,'_').trim().slice(0,72)||'Unknown';
const order=['Field Visit','Pre Survey','Desilting','Shaft Cleaning','Filter Media Removal - Sand','Filter Media Removal - Geo Textile','Filter Media Removal - Grit','Filter Media Removal - Boulder','Filter Media Pouring - Boulder','Filter Media Pouring - Grit','Filter Media Pouring - Geo Textile','Filter Media Pouring - Sand','Recharge Test'];
function sequence(r){
 const n=order.indexOf(r.activity);
 return String(n>=0?n+1:r.activity==='Post Survey'?99:90).padStart(2,'0')+' '+clean(r.activity);
}
function checkSlots(rows){
 const lanes=new Map(),issues=new Map();
 for(const r of rows){
  const {proposedStart:a,proposedEnd:b,planningLane:lane}=r;
  if(!a||!b||!lane){issues.set(r.id,'Unscheduled');continue}
  const date=a.slice(0,10),post=r.activity==='Post Survey';
  if(!Number.isFinite(Date.parse(a))||!Number.isFinite(Date.parse(b))||b<=a||b.slice(0,10)!==date||a.slice(11,16)<'07:00'||b.slice(11,16)>'18:00'||date<(post?'2026-07-03':'2026-06-16')||date>(post?'2026-07-07':'2026-07-02')){
   issues.set(r.id,'Outside hours');continue;
  }
  const key=lane+'|'+date;
  if(!lanes.has(key))lanes.set(key,[]);
  const events=lanes.get(key);
  for(const v of events){
   if(v.proposedStart>=b||v.proposedEnd<=a)continue;
   if(v.site===r.site&&v.block===r.block&&v.activity===r.activity&&v.structure===r.structure&&v.proposedStart===a&&v.proposedEnd===b)continue;
   issues.set(v.id,'Overlap');issues.set(r.id,'Overlap');
  }
  events.push(r);
 }
 return issues;
}
function checkOrder(rows,issues){
 const structures=new Map(),sites=new Map();
 const stages=order.slice(1);
 for(const r of rows){
  if(!r.proposedStart||!r.proposedEnd)continue;
  const site=JSON.stringify([r.block,r.site]);
  if(!sites.has(site))sites.set(site,[]);
  sites.get(site).push(r);
  if(!r.structure||!stages.includes(r.activity))continue;
  const key=JSON.stringify([site,r.structure,r.cycle||'']);
  if(!structures.has(key))structures.set(key,new Map());
  const group=structures.get(key);
  if(!group.has(r.activity))group.set(r.activity,[]);
  group.get(r.activity).push(r);
 }
 for(const group of structures.values()){
  let prior;
  for(const stage of stages){
   const records=group.get(stage);
   if(!records)continue;
   const first=records.reduce((a,b)=>a.proposedStart<b.proposedStart?a:b);
   const last=records.reduce((a,b)=>a.proposedEnd>b.proposedEnd?a:b);
   if(prior&&first.proposedStart<prior.proposedEnd){
    for(const r of records)issues.set(r.id,'Stage order conflict');
   }
   if(stage==='Recharge Test'){
    const media=[...group.entries()].filter(([name])=>name==='Shaft Cleaning'||name.startsWith('Filter Media ')).flatMap(([,rs])=>rs);
    if(!media.length||!group.has('Shaft Cleaning')||!group.has('Filter Media Pouring - Sand')){
     for(const r of records)issues.set(r.id,'Missing recharge prerequisites');
    }else{
     const end=Math.max(...media.map(r=>Date.parse(r.proposedEnd)));
     if(Date.parse(first.proposedStart)-end<120*60000)for(const r of records)issues.set(r.id,'Recharge wait under 2 hours');
    }
   }
   if(!prior||last.proposedEnd>prior.proposedEnd)prior=last;
  }
 }
 for(const records of sites.values()){
  const work=records.filter(r=>stages.includes(r.activity)&&r.activity!=='Pre Survey');
  const pre=records.filter(r=>r.activity==='Pre Survey');
  for(const r of records.filter(r=>r.activity==='Post Survey')){
   if(!pre.length||!work.length||[...pre,...work].some(v=>v.proposedEnd.slice(0,10)>=r.proposedStart.slice(0,10)))issues.set(r.id,'Check post survey timing');
  }
 }
 return issues;
}
function install(app,dir,db){
 const {rows,read}=require('./project-archive').archive(dir,db);
 app.get('/api/rwhs/v3/blocks',async(req,res)=>{
  try{res.set('X-RWHS-Archive','timeline,excel-order,recorded-photos,planned-sequence').json([...new Set((await rows()).map(r=>r.block))].sort())}
  catch{res.status(409).json({error:'V3 workbook unavailable'})}
 });
 app.get('/api/rwhs/v3/preview/:sha',async(req,res)=>{
  try{res.type('jpg').send(await read(req.params.sha,true))}catch{res.sendStatus(404)}
 });
 app.get('/api/rwhs/v3/photos',async(req,res)=>{
  const project=await rows(),checks=checkSlots(project);
  checkOrder(project,checks);
  res.json(project.filter(r=>r.block===req.query.block).map(r=>({site:r.site,service:r.activity,sha:r.sha,id:r.id,seq:sequence(r),recorded:r.actual,planned:r.proposedStart,hold:checks.get(r.id)||r.hold,review:r.hold||r.recordedChecks})));
 });
 app.get('/api/rwhs/v3/site-zip',async(req,res)=>{
  const {block,format,service,site}=req.query;
  if(!block||!['simple','sequence','timeline','excel-order','recorded-photos','planned-sequence'].includes(format))return res.sendStatus(400);
  let data,checks;
  try{const project=await rows();checks=checkSlots(project);if(format==='planned-sequence')checkOrder(project,checks);data=project.filter(r=>(block==='all'||r.block===block)&&(!service||r.activity===service)&&(!site||r.site===site))}
  catch{return res.sendStatus(409)}
  if(!data.length)return res.sendStatus(404);
  const out=new yazl.ZipFile(),used=new Map(),csv=[['Record','Block','Site','Activity','File','Planned start only','Planned end only','Review','Recorded time (workbook)','Sequence checks']];
  const plannedSequence=format==='planned-sequence';
  const simulated=format==='excel-order',photosOnly=simulated||format==='recorded-photos',clock=simulated||plannedSequence?'proposedStart':'actual';
  const counts=new Map();
  if(photosOnly&&!data.some(r=>r.sha))return res.status(404).send('No photo files for this selection.');
  data.sort((a,b)=>a.block.localeCompare(b.block)||a.site.localeCompare(b.site)||(!plannedSequence&&!photosOnly&&format!=='timeline'&&sequence(a).localeCompare(sequence(b)))||(a[clock]||'z').localeCompare(b[clock]||'z')||a.id.localeCompare(b.id));
  for(const r of data){
   let dest=used.get(r.sha);
   if(!dest&&r.sha){
    const folder='Maintenance of RWHS 2026/'+clean(r.block)+'/'+clean(r.site)+'/';
    const seq=sequence(r);
    const ext=(r.imagePath||r.file).match(/\.(?:jpe?g|png|webp)$/i)?.[0]||'.jpg';
    const time=/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(r.actual)?r.actual.replace(/[-:]/g,'').replace(/[ T]/,'_'):'Unknown_time';
    const name=(format==='simple'?clean(path.basename(r.file,path.extname(r.file))):time+'_'+clean(r.activity))+'_'+clean(r.id)+ext;
    if((r.hold||'').startsWith('Repeated'))dest='Review/Shared/'+r.sha.slice(0,16)+ext;
    else if(plannedSequence){
     const issue=checks.get(r.id)||r.hold||(r.block==='Unknown Block'?'Unknown block':'');
     const n=(counts.get(folder)||0)+1;counts.set(folder,n);
     dest=issue?'Review/'+clean(issue)+'/'+folder+clean(r.id)+ext:
      'Planned sequence/'+folder+sequence(r)+'/'+String(n).padStart(4,'0')+'_'+clean(r.id)+ext;
    }
    else if(photosOnly){
     if(!simulated){
      const uncertain=time==='Unknown_time'||r.block==='Unknown Block'||r.hold.startsWith('Check archived');
      dest=(uncertain?'Review/Unverified/':'')+folder+name;
     }else if(checks.has(r.id)||r.hold||r.block==='Unknown Block')dest='Review/'+(checks.get(r.id)||'Unverified')+'/'+clean(r.block)+'/'+clean(r.site)+'/'+clean(r.activity)+'_'+clean(r.id)+ext;
     else{
      const n=(counts.get(folder)||0)+1;counts.set(folder,n);
      dest='Excel plan/'+folder+String(n).padStart(4,'0')+'_'+clean(r.activity)+'_'+clean(r.id)+ext;
     }
    }else dest=folder+(format==='timeline'?'':format==='sequence'?seq+'/':seq.slice(0,2)+'_')+name;
    used.set(r.sha,dest);
    out.addReadStreamLazy(dest,{compress:false},cb=>read(r.sha).then(b=>cb(null,Readable.from([b])),cb));
   }
   csv.push([r.id,r.block,r.site,r.activity,dest||'',r.proposedStart,r.proposedEnd,dest?(plannedSequence?(checks.get(r.id)||r.hold||'Planning only'):r.hold):'File unavailable',r.actual,r.recordedChecks]);
  }
  if(!photosOnly){
  out.addBuffer(Buffer.from('\ufeff'+csv.map(r=>r.map(quote).join(',')).join('\r\n')),'Planning/sequence.csv');
  const sheet=csv.map((row,n)=>row.map(v=>({value:String(v??''),type:String,...(!n?{fontWeight:'bold',backgroundColor:'#183450',color:'#ffffff'}:{})})));
  const excel=await require('write-excel-file/node')(sheet,{sheet:'Site photos',stickyRowsCount:1,columns:[12,18,45,38,80,24,24,55,26,65].map(width=>({width}))}).toBuffer();
  out.addBuffer(excel,'Service report.xlsx');
  }
  res.attachment('RWHS_'+(block==='all'?'All_Blocks':clean(block))+(site?'_'+clean(site):'')+(service?'_'+clean(service):'')+'_'+format+'.zip');
  out.on('error',()=>res.destroy());
  res.on('close',()=>out.outputStream.destroy());
  out.outputStream.pipe(res);out.end();
 });
}
module.exports={install,checkSlots,checkOrder};
