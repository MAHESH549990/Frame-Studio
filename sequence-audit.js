// Read-only checks of recorded photo times. These are review signals, not proof
// of when work occurred. No source photographs or timestamps are changed.
const order=['Pre Survey','Desilting','Shaft Cleaning',
 'Filter Media Removal - Sand','Filter Media Removal - Geo Textile',
 'Filter Media Removal - Grit','Filter Media Removal - Boulder',
 'Filter Media Pouring - Boulder','Filter Media Pouring - Grit',
 'Filter Media Pouring - Geo Textile','Filter Media Pouring - Sand','Recharge Test'];
function minute(value){
 if(typeof value!=='string')return null;
 const m=value.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(?::\d\d)?$/);
 if(!m)return null;
 const s=m[1]+'T'+m[2],n=Date.parse(s+'Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,16)===s?n:null;
}
function audit(rows){
 const blocks=new Map(),groups=new Map(),sites=new Map();
 const key=(...v)=>JSON.stringify(v.map(x=>String(x??'').trim().toLowerCase()));
 for(const r of rows){
  const block=String(r.block||'Unknown Block').trim()||'Unknown Block';
  if(!blocks.has(block))blocks.set(block,{block,records:0,unassessed:0,groups:0,conflicts:0,postWarnings:0,issues:[]});
  const b=blocks.get(block);b.records++;
  const time=minute(r.actual),rank=order.findIndex(a=>a.toLowerCase()===String(r.activity).trim().toLowerCase());
  if(!r.sha||!r.site||time===null||block==='Unknown Block'){b.unassessed++;continue;}
  const event={id:r.id,activity:r.activity,time:r.actual,minute:time,rank,sha:r.sha};
  const sk=key(block,r.site);
  if(!sites.has(sk))sites.set(sk,{b,site:r.site,events:[]});
  sites.get(sk).events.push(event);
  if(!r.structure||rank<0){b.unassessed++;continue;}
  const gk=key(block,r.site,r.structure,r.shaft||'',r.cycle||'');
  if(!groups.has(gk))groups.set(gk,{b,site:r.site,structure:r.structure,shaft:r.shaft,events:[]});
  groups.get(gk).events.push(event);
 }
 for(const g of groups.values()){
  const ranks=new Set(g.events.map(e=>e.rank));
  if(ranks.size<2){g.b.unassessed+=g.events.length;continue;}
  g.b.groups++;
  let latest=null,conflict=null;
  for(const rank of [...ranks].sort((a,b)=>a-b)){
   const stage=g.events.filter(e=>e.rank===rank).sort((a,b)=>a.minute-b.minute);
   if(latest&&stage[0].minute<latest.minute&&!conflict)conflict={earlierStage:latest,laterStage:stage[0]};
   const last=stage[stage.length-1];
   if(!latest||last.minute>latest.minute)latest=last;
  }
  if(conflict){
   g.b.conflicts++;
   g.b.issues.push({type:'Activity order needs review',site:g.site,structure:g.structure,shaft:g.shaft,...conflict});
  }
 }
 for(const s of sites.values()){
  const work=s.events.filter(e=>e.activity.toLowerCase()!=='post survey');
  if(!work.length)continue;
  const last=work.reduce((a,b)=>a.minute>b.minute?a:b);
  for(const e of s.events.filter(e=>e.activity.toLowerCase()==='post survey')){
   if(e.time.slice(0,10)<=last.time.slice(0,10)){
    s.b.postWarnings++;
    s.b.issues.push({type:'Post survey not on a later date than last site record',site:s.site,earlierStage:last,laterStage:e});
   }
  }
 }
 return [...blocks.values()].sort((a,b)=>a.block.localeCompare(b.block));
}
function install(app,store){
 app.get('/api/sequence-audit',async(req,res)=>{
  try{res.json({basis:'Recorded photo times; unverified',blocks:audit(await store.rows())});}
  catch{res.status(503).json({error:'Could not read the photo archive.'});}
 });
}
module.exports={audit,install,minute};
