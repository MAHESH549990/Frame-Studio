const ponds=require('./ponds');
const {makePlan}=require('./planner');
const {quote}=require('./review-export');
const crypto=require('node:crypto');
const Zip=require('adm-zip');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const clean=value=>String(value||'').trim().normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
const stages=new Set(['pre','desilting','cleaning','remove_sand','remove_geotextile','remove_grit','remove_boulders','fill_boulders','fill_grit','fill_geotextile','fill_sand','recharge_test','post']);
function build(p,opts={}){
 const rows=JSON.parse(p.result),settings=JSON.parse(p.settings);
 const {start,end,postEnd}=settings;
 const speed=Number(opts.speed??30);
 const crews=Number(opts.crews??4),gap=Number(opts.gap??195);
 const anchor=opts.anchor||start+'T07:00';
 const groups=new Map(),missing=[],context=new Map(),surveys=[],bySite=new Map();
 for(const [index,r] of rows.entries()){
  const block=r.block||r.stamp?.block||'',site=r.location||'',structure=r.structure||'',cycle=r.cycle||'1';
  const stage=stages.has(r.stage)?r.stage:r.filenameStage;
  const item={index,file:r.file,block,site,structure,cycle,stage,observed:r.observed||r.stamp?.stamp||r.captured||'',recorded:r.time||''};
  const siteKey=JSON.stringify([block,site,cycle].map(clean));
  if(clean(site)&&!clean(structure)&&['pre','post'].includes(stage)){
   surveys.push({siteKey,item});continue;
  }
  if(!clean(site)||!clean(structure)||!stages.has(stage)){
   missing.push({...item,reason:'Check site, structure or activity'});continue;
  }
  const key=JSON.stringify([block,site,structure,cycle].map(clean));
  if(!groups.has(key))groups.set(key,{id:'G'+(groups.size+1),items:[],siteKey});
  if(!bySite.has(siteKey))bySite.set(siteKey,groups.get(key));
  groups.get(key).items.push(item);
 }
 for(const {siteKey,item} of surveys){
  const group=bySite.get(siteKey);
  if(group)group.items.push(item);
  else missing.push({...item,reason:'No matching site and cycle with a known structure'});
 }
 if(!groups.size)throw Error('Add a site, structure ID and activity to at least one photo, then refresh suggestions.');
 const sites=[],postDays=new Map();
 for(const g of groups.values())for(const i of g.items){
  if(i.stage==='post'&&rows[i.index].plannedDay){
   if(!postDays.has(g.siteKey))postDays.set(g.siteKey,new Set());
   postDays.get(g.siteKey).add(rows[i.index].plannedDay);
  }
 }
 for(const group of groups.values()){
  const starts=group.items.filter(i=>i.stage==='pre'&&rows[i.index].confirmed).map(i=>i.recorded.slice(0,16))
    .filter(t=>t>=anchor&&t.slice(0,10)<=end&&t.slice(11)>='07:00'&&t.slice(11)<'18:00').sort();
  const ends=group.items.filter(i=>rows[i.index].confirmed&&/^(cleaning|remove_|fill_)/.test(i.stage))
   .map(i=>rows[i.index].endtime).filter(t=>/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(t)&&Number.isFinite(Date.parse(t+'Z')));
  const {site,block}=group.items[0];
  const preferred=postDays.get(group.siteKey);
  context.set(group.id,{site,pond:ponds.lookup(site,block),siteKey:group.siteKey,postDay:preferred?.size===1?[...preferred][0]:null,finish:Math.max(-Infinity,...ends.map(t=>Math.ceil(Date.parse(t+'Z')/60000)))});
  sites.push(group.id+' | '+(starts[0]||anchor));
 }
 const plan=makePlan({start,end,postEnd,crews,rechargeGap:gap,travel:'ponds',speed,preMinutes:30,desiltMinutes:30,postMinutes:90,restMinutes:10,durationMode:'mid',sites:sites.join('\n')},context);
 const events=new Map(plan.events.map(e=>[e.structure+'|'+e.stage,e]));
 const siteEvents=new Map(plan.events.filter(e=>['pre','post'].includes(e.stage)).map(e=>[context.get(e.structure).siteKey+'|'+e.stage,e]));
 const items=[];
 for(const group of groups.values())for(const i of group.items){
  const e=siteEvents.get(group.siteKey+'|'+i.stage)||events.get(group.id+'|'+i.stage);
  if(!e){missing.push({...i,reason:'No available slot in date window'});continue;}
  items.push({...i,group:group.id,start:e.start,end:e.end,crew:e.crew});
 }
 items.sort((a,b)=>a.start.localeCompare(b.start)||a.index-b.index);
 const trips=plan.events.filter(e=>e.stage==='travel').map(e=>({...e,from:context.get(e.from).site,to:context.get(e.to).site}));
 const result={items,missing,warnings:plan.warnings,daily:plan.daily,anchor,crews,gap,speed,trips,assumptions:plan.assumptions};
 return {...result,revision:hash(JSON.stringify([p.id,p.settings,hash(p.result),result]))};
}
async function checkAssignments(plan,p,db){
 const rows=JSON.parse(p.result);
 const assignments=plan.items.map(i=>({...rows[i.index],block:i.block,location:i.site,time:i.start,endtime:i.end}));
 const {workerConflicts}=require('./rwhs');
 const staff=await workerConflicts(db,p.id,assignments);
 plan.workerChecks=staff;
 plan.blocked=staff.issues.some(i=>i.type==='conflict');
 plan.revision=hash(JSON.stringify([plan.revision,staff]));
 return plan;
}
let exporting=false;
function routes(app,db){
 app.post('/api/rwhs/projects/:id/schedule/:action',async(req,res)=>{
  const action=req.params.action;
  if(!['preview','confirm'].includes(action))return res.sendStatus(404);
  const p=await db.get('SELECT * FROM rwhs_projects WHERE id=?',req.params.id);
  if(!p)return res.sendStatus(404);
  let plan;
  try{plan=await checkAssignments(build(p,req.body||{}),p,db);}catch(e){return res.status(422).json({error:e.message});}
  if(action==='preview')return res.json(plan);
  if(plan.blocked)return res.status(409).json({error:'Verified worker IDs overlap across sites. Review the assignments before confirming.'});
  if(!plan.items.length||req.body?.confirmed!==true||plan.revision!==req.body.revision)return res.status(409).json({error:'Refresh and confirm the current suggestions first.'});
  if(exporting)return res.status(429).json({error:'Another ZIP is being prepared. Try again shortly.'});
  exporting=true;
  try{
   const parts=await db.all('SELECT payload FROM rwhs_archives WHERE project_id=? ORDER BY part_no',p.id);
   if(!parts.length)return res.status(409).json({error:'Reimport this older ZIP to create planning copies.'});
   const src=new Zip(Buffer.concat(parts.map(r=>Buffer.from(r.payload))));
   const photos=src.getEntries().filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
   const out=new Zip(),rows=JSON.parse(p.result);
   const csv=[['Planning copy','Source','Block','Site','Structure','Cycle','Activity','Original photo time','Recorded start','Planned start','Planned end','Planning crew','Review','Source SHA-256']];
   for(const [k,i] of [...plan.items,...plan.missing].entries()){
    if(res.destroyed)return;
    let path='';
    if(i.start){
     const bytes=photos[i.index]?.getData();
     if(!bytes||hash(bytes)!==rows[i.index].sha)throw Error('Archive mismatch');
     path='Planning copies/'+i.start.slice(0,10)+'/PLANNED_'+i.start.replace(/[-:]/g,'').replace('T','_')+'_'+String(k+1).padStart(4,'0')+'-'+i.group+'-'+i.stage+photos[i.index].entryName.match(/\.(jpe?g|png|webp)$/i)[0];
     out.addFile(path,bytes);
    }
    csv.push([path,i.file,i.block,i.site,i.structure,i.cycle,i.stage,i.observed,i.recorded,i.start,i.end,i.crew,i.reason||'Planning only',rows[i.index].sha]);
   }
   const stamp=new Date().toISOString();
   out.addFile('planned-sequence.csv',Buffer.from('\ufeff'+csv.map(r=>r.map(quote).join(',')).join('\r\n')));
   const daily=[['Work day','Desilting slots','Filter media slots','Daily range 8-12'],...plan.daily.map(d=>[d.date,d.desilting,d.filterMedia,d.withinRange?'OK':'Review'])];
   out.addFile('planned-capacity.csv',Buffer.from('\ufeff'+daily.map(r=>r.map(quote).join(',')).join('\r\n')));
   const trips=[['From','To','Planning crew','Start','End','Direct km','Estimated min'],...plan.trips.map(t=>[t.from,t.to,t.crew,t.start,t.end,t.distanceKm,t.minutes])];
   out.addFile('planned-travel.csv',Buffer.from('\ufeff'+trips.map(r=>r.map(quote).join(',')).join('\r\n')));
   out.addFile('planning-notes.txt',Buffer.from(['PLANNED in a filename identifies the proposed start time. Original image bytes, stamps and metadata are unchanged.','Confirmed for planning at '+stamp,plan.items.length+' copies. '+plan.missing.length+' unplanned rows listed in CSV.',plan.assumptions,...plan.warnings].join('\n')));
   const data=out.toBuffer();
   const latest=await db.get('SELECT result FROM rwhs_projects WHERE id=?',p.id);
   if(latest.result!==p.result)return res.status(409).json({error:'Review changed. Refresh the suggestions.'});
   await db.run('INSERT INTO rwhs_audit(project_id,user_id,created,changes) VALUES(?,?,?,?)',p.id,0,stamp,JSON.stringify({type:'planning copies',...plan}));
   res.attachment('planning-copies-'+p.id+'.zip').type('application/zip').send(data);
  }finally{exporting=false}
 });
}
module.exports={build,routes,checkAssignments};
