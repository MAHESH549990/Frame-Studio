const fs=require('fs'),path=require('path');
const directory=process.env.DATA_DIR||path.join(__dirname,'data');
const key=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function load(){
 const file=path.join(directory,'ponds.json');
 if(!fs.existsSync(file))return [];
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
const ponds=load();
function lookup(site,block){
 const rows=ponds.filter(p=>key(p.site)===key(site)&&(!block||key(p.block)===key(block)));
 return rows.length===1?rows[0]:null;
}
function distance(a,b){
 const rad=Math.PI/180;
 const h=Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lon-b.lon)*rad/2)**2;
 return Number((12742*Math.asin(Math.sqrt(Math.min(1,h)))).toFixed(2));
}
function minutes(km,speed=30){
 return Math.max(40,Math.ceil(10+km*1.3*60/speed));
}
function trip(a,b,speed=30){
 if(!a||!b)return {distanceKm:null,minutes:60,source:'Unknown route · 60 min fallback'};
 const distanceKm=distance(a,b);
 return {distanceKm,minutes:a===b?0:minutes(distanceKm,speed),source:'Pond coordinates · estimate'};
}
module.exports={lookup,ponds,distance,minutes,trip};
if(require.main===module){
 const {quote}=require('./review-export');
 const list=[['From block','From pond','To block','To pond','Straight line km','Estimated min at 30 km/h (1.3x distance + 10 min, min 40)','One hour check']];
 for(let i=0;i<ponds.length;i++)for(const b of ponds.slice(i+1)){
  const a=ponds[i],r=trip(a,b);
  list.push([a.block,a.site,b.block,b.site,r.distanceKm,r.minutes,r.minutes>60?'Review route':'Within limit']);
 }
 fs.writeFileSync('output/pond-distances.csv','\ufeff'+list.map(r=>r.map(quote).join(',')).join('\r\n'));
 console.log(ponds.length,list.length-1,list.slice(1,4),list.filter(r=>r[6]==='Review route').length);
}
