const ponds=require('./ponds');
// Estimates for planning only. No photo or observation records are changed.
const MEDIA=[
 ['cleaning',20,25],['remove_sand',30,35],['remove_geotextile',5,10],['remove_grit',40,45],['remove_boulders',40,45],
 ['fill_boulders',30,35],['fill_grit',30,35],['fill_geotextile',5,10],['fill_sand',20,30]
];
const MINUTE=60000,DAY=1440;
function postWindow(start){
 return /^2026-0[67]-/.test(start||'')?{first:'2026-07-03',last:'2026-07-07'}:null;
}
function wallMinute(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))return NaN;
 const n=Date.parse(value+'Z')/MINUTE;
 return Number.isFinite(n)&&new Date(n*MINUTE).toISOString().slice(0,16)===value?n:NaN;
}
const dateOf=n=>new Date(n*MINUTE).toISOString().slice(0,10);
const stamp=n=>new Date(n*MINUTE).toISOString().slice(0,16);
function dayOf(n){return Math.floor(n/DAY)*DAY;}
function makePlan(input,context=new Map()){
 const window=postWindow(input.start);
 if(window&&(input.postEnd<window.first||input.postEnd>window.last))throw Error('For this project, set the post-service deadline between 3 and 7 July 2026.');
 const start=wallMinute(input.start+'T07:00'),end=wallMinute(input.end+'T18:00'),deadline=wallMinute(input.postEnd+'T18:00');
 if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(deadline)||start>end||end>deadline||deadline-start>366*DAY)throw Error('Enter valid dates in order within one year.');
 const number=(key,min,max)=>{const n=Number(input[key]);if(!Number.isInteger(n)||n<min||n>max)throw Error('Enter a valid '+key+'.');return n;};
 const usePonds=input.travel==='ponds';
 const speed=input.speed===undefined?30:number('speed',5,100);
 const crews=number('crews',1,50),travel=usePonds?60:input.travel==='auto'?null:input.travel==null?60:number('travel',40,60),pre=number('preMinutes',1,480),
  desilt=number('desiltMinutes',1,480),post=number('postMinutes',1,480),rest=number('restMinutes',0,60);
 const lines=String(input.sites||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(!lines.length||lines.length>500)throw Error('Enter 1 to 500 structures, one per line.');
 const ids=new Set(),coords=new Map(),sites=lines.map(line=>{
  const phrase=line.match(/^(.+?)\s+(?:pre(?:[ -]service)?|प्री\s*सर्विस)\s+(\d{4}-\d\d-\d\d[ T]\d\d:\d\d)$/i);
  const [rawId,rawTime,...extra]=phrase?[phrase[1],phrase[2]]:line.split('|').map(s=>s.trim());
  const id=rawId?.slice(0,80),earliest=wallMinute((rawTime||'').replace(' ','T'));
  if(!id||!Number.isFinite(earliest)||earliest<start||earliest>end||earliest%DAY<420||earliest%DAY>=1080)throw Error('Use Structure ID | YYYY-MM-DD HH:mm inside working hours.');
  if(extra.length){
   const [lat,lon]=extra.map(Number);
   if(extra.length!==2||extra.some(v=>!v||!Number.isFinite(Number(v)))||Math.abs(lat)>90||Math.abs(lon)>180)throw Error('Use latitude and longitude in decimal degrees after the time.');
   coords.set(id,[lat*Math.PI/180,lon*Math.PI/180]);
  }
  if(ids.has(id.toLowerCase()))throw Error('Structure IDs must be unique in this plan.');
  const pond=context.get(id)?.pond||ponds.lookup(id);
  if(pond&&!coords.has(id))coords.set(id,[pond.lat*Math.PI/180,pond.lon*Math.PI/180]);
  ids.add(id.toLowerCase());return {id,earliest};
 }).sort((a,b)=>a.earliest-b.earliest);
 const routes=new Map(),routeKey=(a,b)=>[a.toLowerCase(),b.toLowerCase()].sort().join('\0');
 for(const line of String(input.routes||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
  const [a,b,minutes,...extra]=line.split('|').map(s=>s.trim()),n=Number(minutes);
  if(extra.length||!a||!b||!ids.has(a.toLowerCase())||!ids.has(b.toLowerCase())||minutes===''||!Number.isInteger(n)||n<40||n>60)throw Error('Use Site A | Site B | travel minutes (40–60) for routes.');
  routes.set(routeKey(a,b),n);
 }
 function travelBetween(a,b){
  if(a===b)return 0;
  const key=routeKey(a,b);
  if(!routes.has(key)){
   if(usePonds){
    const km=distanceKm(a,b);
    const same=context.get(a)?.siteKey&&context.get(a).siteKey===context.get(b)?.siteKey;
    const estimate=same?0:km===null?60:ponds.minutes(km,speed);
    routes.set(key,estimate);
    return estimate;
   }
   // Repeatable estimates keep preview, save and export consistent.
   const seed=require('node:crypto').createHash('sha256').update(input.start+'|'+key).digest().readUInt32BE();
   routes.set(key,travel??(40+seed%21));
  }
  return routes.get(key);
 }
 function distanceKm(a,b){
  if(!coords.has(a)||!coords.has(b))return null;
  const [lat,lon]=coords.get(a),[lat2,lon2]=coords.get(b);
  const h=Math.sin((lat2-lat)/2)**2+Math.cos(lat)*Math.cos(lat2)*Math.sin((lon2-lon)/2)**2;
  return Number((12742*Math.asin(Math.sqrt(Math.min(1,h)))).toFixed(2));
 }
 const calendars=Array.from({length:crews},()=>[]),events=[],warnings=[];
 if(usePonds)for(const {id} of sites)if(!coords.has(id))warnings.push(id+' has no matching pond coordinates. Using 60 min for unknown routes.');
 const dayCounts=new Map(),surveyCounts=new Map();
 // Insert a whole block into a crew calendar, allowing travel between sites.
 function slot(site,earliest,latest,duration,isWork=false,isPre=false){
  let best=null;
  for(let c=0;c<crews;c++){
   const booked=calendars[c];
   for(let day=dayOf(earliest);day<=dayOf(latest);day+=DAY){
    if(isWork&&(dayCounts.get(day)||0)>=target)continue;
    if(isPre&&(surveyCounts.get(day)||0)>=12)continue;
    const low=Math.max(earliest,day+420),high=Math.min(latest,day+1080);
    if(low+duration>high)continue;
    const sameDay=booked.filter(b=>dayOf(b.start)===day).sort((a,b)=>a.start-b.start);
    for(let i=0;i<=sameDay.length;i++){
     const prev=sameDay[i-1],next=sameDay[i];
     if(usePonds&&((prev&&travelBetween(prev.site,site)>60)||(next&&travelBetween(site,next.site)>60)))continue;
     const from=prev?prev.end+travelBetween(prev.site,site):low;
     const until=next?next.start-travelBetween(site,next.site):high;
     const t=Math.max(low,from);
     if(t+duration<=Math.min(high,until)&&(!best||t<best.start))best={site,crew:c+1,start:t,end:t+duration};
    }
    if(best&&best.start<day+DAY)break;
   }
  }
  if(best)calendars[best.crew-1].push(best);
  return best;
 }
 const mode=input.durationMode||'max';
 if(!['min','mid','max'].includes(mode))throw Error('Choose a duration estimate.');
 const media=MEDIA.map(([stage,min,max])=>[stage,mode==='min'?min:mode==='mid'?Math.round((min+max)/2):max]);
 const gap=Number(input.rechargeGap??120);
 if(![120,195,1440].includes(gap))throw Error('Choose a 2-hour, 3-hour 15-minute or 24-hour wait before recharge testing.');
 const recharge=input.rechargeMinutes==null?15:number('rechargeMinutes',1,480);
 const workSteps=[['desilting',desilt],...media.slice(0,2),['rest',rest],...media.slice(2)];
 const workDuration=workSteps.reduce((n,s)=>n+s[1],0);
 const daysNeeded=Math.ceil(sites.length/12),balanced=Math.ceil(sites.length/daysNeeded);
 const target=balanced>=8?balanced:12;
 const ready=[];
 function add(block,steps){
  let t=block.start;
  for(const [stage,duration] of steps){if(duration)events.push({structure:block.site,crew:block.crew,stage,start:stamp(t),end:stamp(t+duration),minutes:duration});t+=duration;}
 }
 const capacity=12*(1+(dayOf(end)-dayOf(start))/DAY);
 if(sites.length>capacity)warnings.push(sites.length+' structures exceed the work window capacity of '+capacity+' at 12 per day. Review unassigned work.');
 const keyFor=id=>context.get(id)?.siteKey||id;
 const surveys=new Map(),anchors=new Map();
 for(const site of sites)anchors.set(keyFor(site.id),site.earliest);
 for(const site of sites){
  const key=keyFor(site.id);
  if(surveys.has(key)){
   const survey=surveys.get(key);
   if(survey)ready.push({id:site.id,after:survey.end});
   continue;
  }
  const block=slot(site.id,anchors.get(key),end,pre,false,true);
  surveys.set(key,block);
  if(!block){warnings.push(site.id+' has no available pre-service slot.');continue;}
  const preDay=dayOf(block.start);
  surveyCounts.set(preDay,(surveyCounts.get(preDay)||0)+1);
  if(block.start!==site.earliest)warnings.push(site.id+' pre-service moved to '+stamp(block.start)+' because of team availability or travel.');
  add(block,[['pre',pre]]);ready.push({id:site.id,after:block.end});
 }
 const pendingPosts=[],siteEnd=new Map();
 for(const site of ready){
  const block=slot(site.id,site.after,end,workDuration,true);
  if(!block){warnings.push(site.id+' has no available work slot before the work end.');continue;}
  const day=dayOf(block.start);dayCounts.set(day,(dayCounts.get(day)||0)+1);
  add(block,workSteps);
  const ref=context.get(site.id);
  const testBlock=slot(site.id,Math.max(block.end,ref?.finish??-Infinity)+gap,end,recharge);
  if(!testBlock){warnings.push(site.id+' has no recharge test slot after the required wait. Post-service remains unscheduled.');continue;}
  add(testBlock,[['recharge_test',recharge]]);
  const key=ref?.siteKey||site.id;
  siteEnd.set(key,Math.max(testBlock.end,siteEnd.get(key)||0));
  pendingPosts.push({site,key});
 }
 const postSites=new Set();
 for(const {site,key} of pendingPosts){
  if(postSites.has(key))continue;
  postSites.add(key);
  if(context.size&&[...context.values()].filter(x=>x.siteKey===key).length!==pendingPosts.filter(x=>x.key===key).length){
   warnings.push(site.id+' has unfinished work at this site. Post-service remains unscheduled.');continue;
  }
  const postFloor=window?wallMinute(window.first+'T07:00'):-Infinity;
  const earliest=Math.max(postFloor,dayOf(siteEnd.get(key))+DAY+420);
  const preference=context.get(site.id)?.postDay;
  const preferred=wallMinute(preference+'T07:00');
  const preferredSlot=Number.isFinite(preferred)&&preferred>=earliest&&preferred<=deadline?
    slot(site.id,preferred,Math.min(preferred+660,deadline),post):null;
  const postBlock=preferredSlot||slot(site.id,earliest,deadline,post);
  if(preference&&!preferredSlot)warnings.push(site.id+' could not use the workbook post-survey day '+preference+'. Check the schedule.');
  if(!postBlock)warnings.push(site.id+' has no available post-service slot before the deadline.');
  else add(postBlock,[['post',post]]);
 }
 const daily=[...dayCounts].sort((a,b)=>a[0]-b[0]).map(([day,count])=>({date:dateOf(day),desilting:count,filterMedia:count,withinRange:count>=8&&count<=12}));
 for(const d of daily)if(!d.withinRange)warnings.push(d.date+' has '+d.desilting+' structures. The proposed daily range is 8–12.');
 for(let c=0;c<crews;c++){
  const blocks=calendars[c].sort((a,b)=>a.start-b.start);
  for(let i=1;i<blocks.length;i++){
   const a=blocks[i-1],b=blocks[i];
   const minutes=travelBetween(a.site,b.site);
   if(a.site!==b.site&&dayOf(a.start)===dayOf(b.start)&&minutes)
    events.push({structure:a.site+' → '+b.site,crew:c+1,stage:'travel',from:a.site,to:b.site,start:stamp(a.end),end:stamp(a.end+minutes),minutes,distanceKm:distanceKm(a.site,b.site)});
  }
 }
 events.sort((a,b)=>a.start.localeCompare(b.start)||a.crew-b.crew);
 if(usePonds){
  for(let i=1;i<sites.length;i++){
   const a=sites[i-1].id,b=sites[i].id,minutes=travelBetween(a,b);
   if(minutes>60)warnings.push(a+' to '+b+' would take about '+minutes+' min. No direct same-day team transfer scheduled for this pair.');
  }
 }
 return {events,daily,warnings,rechargeGap:gap,assumptions:(usePonds?'Travel uses 1.3 times direct distance at '+speed+' km/h plus 10 min, with a 40 min minimum between ponds. Trips above 60 min need another team or day. ':'')+'Planning estimates only. Clean the shaft before removal. Wait at least '+(gap/60)+' hours after refilling before the recharge test ('+recharge+' min estimated). Post-service starts on a later calendar day. Distances are straight-line estimates.'};
}
async function init(db){
 const id=db.local?'INTEGER PRIMARY KEY AUTOINCREMENT':'BIGINT PRIMARY KEY AUTO_INCREMENT';
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_plans(id '+id+', name VARCHAR(150), input_data '+(db.local?'TEXT':'LONGTEXT')+', result '+(db.local?'TEXT':'LONGTEXT')+', created VARCHAR(32), user_id BIGINT)');
}
function routes(app,db){
 app.post('/api/rwhs/plans/preview',(req,res)=>{
  try{res.json(makePlan(req.body||{}));}catch(e){res.status(400).json({error:e.message});}
 });
 app.post('/api/rwhs/plans',async(req,res)=>{
  try{
   const input=req.body||{},result=makePlan(input),name=String(input.name||'RWHS plan').slice(0,150);
   const clean={name};for(const key of ['start','end','postEnd','crews','travel','preMinutes','desiltMinutes','postMinutes','restMinutes','sites','routes','durationMode','speed','rechargeGap','rechargeMinutes'])clean[key]=input[key];
   const r=await db.run('INSERT INTO rwhs_plans(name,input_data,result,created,user_id) VALUES(?,?,?,?,?)',name,JSON.stringify(clean),JSON.stringify(result),new Date().toISOString(),0);
   res.json({id:Number(r.lastInsertRowid)});
  }catch(e){res.status(400).json({error:e.message});}
 });
 app.get('/api/rwhs/plans',async(req,res)=>res.json(await db.all('SELECT id,name,created FROM rwhs_plans ORDER BY id DESC')));
 app.get('/api/rwhs/plans/:id',async(req,res)=>{
  const r=await db.get('SELECT * FROM rwhs_plans WHERE id=?',req.params.id);
  if(!r)return res.sendStatus(404);res.json({name:r.name,input:JSON.parse(r.input_data),result:JSON.parse(r.result)});
 });
 app.get('/api/rwhs/plans/:id/compare/:projectId',async(req,res)=>{
  const plan=await db.get('SELECT result FROM rwhs_plans WHERE id=?',req.params.id);
  const project=await db.get('SELECT result FROM rwhs_projects WHERE id=?',req.params.projectId);
  if(!plan||!project)return res.status(404).json({error:'Plan or photo review not found.'});
  const events=JSON.parse(plan.result).events,photos=JSON.parse(project.result),byActivity=new Map();
  for(const photo of photos){
   if(!photo.structure||!photo.stage)continue;
   const key=photo.structure.trim().toLowerCase()+'|'+photo.stage;
   if(!byActivity.has(key))byActivity.set(key,[]);
   byActivity.get(key).push(photo);
  }
  const rows=events.filter(e=>!['travel','rest'].includes(e.stage)).map(e=>{
   const matches=byActivity.get(e.structure.trim().toLowerCase()+'|'+e.stage)||[];
   return {...e,photos:matches.map(p=>({file:p.file,cycle:p.cycle||'',confirmed:!!p.confirmed,
    recordedStart:p.time||'',photoTime:p.observed||p.stamp?.stamp||p.captured||''}))};
  });
  res.json({rows});
 });
}
module.exports={init,routes,makePlan,MEDIA,postWindow};
