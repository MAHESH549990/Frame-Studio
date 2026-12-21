const {test}=require('node:test'),assert=require('node:assert/strict');
const {extractFields,workerConflicts}=require('./rwhs');
test('OCR fields preserve printed values and handle spaced separators',()=>{
 const r=extractFields(['Service cycle: 12','Time: 26 / 06 / 2026 12 : 39 : 00 PM','Activity: Recharge Test'].map(text=>[{text}]));
 assert.equal(r.cycle,'12');assert.equal(r.stamp,'2026-06-26T12:39:00');assert.equal(r.stage,'recharge_test');
});
test('Verified IDs cross review boundaries and skip unconfirmed records',async()=>{
 let saved=[];
 const db={all:async()=>saved};
 const a={confirmed:true,workers:'W-11, W-21',location:'A',file:'a.jpg',time:'2026-06-17T11:00',endtime:'2026-06-17T12:00'};
 const b={...a,location:'B',file:'b.jpg',workers:'w-21'};
 assert.equal((await workerConflicts(db,2,[a,b])).issues.length,1);
 assert.equal((await workerConflicts(db,2,[a,{...b,confirmed:false}])).issues.length,0);
 saved=[{project_id:1,visits:JSON.stringify([{id:'w-21',file:'a.jpg',location:'A',start:Date.parse(a.time),end:Date.parse(a.endtime),time:a.time}])}];
 assert.match((await workerConflicts(db,2,[b])).issues[0].otherFile,/Review #1/);
});

test('Revised planning respects the 195 minute gap, confirmed end times and post dates',()=>{
 const {build}=require('./schedule-copies');
 const row={block:'Block A',location:'Example',structure:'1',cycle:'1',confirmed:true};
 const p={id:1,settings:JSON.stringify({start:'2026-06-16',end:'2026-07-02',postEnd:'2026-07-07'}),result:JSON.stringify([
 {...row,file:'refill.png',stage:'fill_sand',endtime:'2026-06-17T13:00'},
 {...row,file:'test.png',stage:'recharge_test'},
 {...row,file:'survey.png',stage:'post'},
 {...row,file:'unknown.png',stage:'other'}])};
 const plan=build(p);
 assert.equal(plan.items.find(i=>i.stage==='recharge_test').start,'2026-06-17T16:15');
 assert.equal(plan.items.find(i=>i.stage==='post').start.slice(0,10),'2026-07-03');
 assert.equal(plan.missing.length,1);
 assert.notEqual(build(p,{gap:120}).revision,plan.revision);
});
test('Route estimates use coordinates and prevent same-day hops above an hour',()=>{
 const {makePlan}=require('./planner');
 const p={start:'2026-06-16',end:'2026-07-02',postEnd:'2026-07-07',crews:1,travel:'ponds',preMinutes:30,desiltMinutes:30,postMinutes:90,restMinutes:10,sites:'A | 2026-06-16 07:00 | 25 | 74\nB | 2026-06-16 08:00 | 26 | 74'};
 const plan=makePlan(p);
 const starts=plan.events.filter(e=>e.stage==='pre').map(e=>e.start.slice(0,10));
 assert.equal(new Set(starts).size,2);
 assert.ok(plan.warnings.some(x=>x.includes('No direct same-day')));
});
test('Post surveys stay inside 3–7 July and follow pre-service and final work for the whole site',()=>{
 const {validate}=require('./rwhs'),{build}=require('./schedule-copies');
 const settings={start:'2026-06-16',end:'2026-07-02',postEnd:'2026-07-07'};
 const base={block:'A',location:'Test site',structure:'',cycle:'1',confirmed:true};
 const rows=[
  {...base,stage:'pre',file:'before.jpg',time:'2026-06-16T08:00'},
  {...base,stage:'cleaning',structure:'1',file:'1.jpg',time:'2026-06-18T09:00'},
  {...base,stage:'fill_sand',structure:'2',file:'2.jpg',time:'2026-07-02T07:00',endtime:'2026-07-02T08:00'},
  {...base,stage:'post',file:'after.jpg',time:'2026-07-07T12:00'}
 ];
 const postIssues=()=>validate(rows,settings).filter(i=>i.file==='after.jpg'&&i.type==='conflict');
 assert.deepEqual(postIssues(),[]);
 rows[3].time='2026-07-03T07:00';assert.deepEqual(postIssues(),[]);
 for(const t of ['2026-07-02','2026-07-08','2026-12-07']){
  rows[3].time=t+'T09:00';assert.ok(postIssues().some(i=>i.message.includes('3 and 7 July')));
 }
 rows[3].time='2026-07-03T09:00';
 rows[0].time='2026-07-03T08:00';assert.ok(postIssues().some(i=>i.message.includes('pre-service')));
 rows[0].time='2026-06-16T08:00';
 const run=()=>build({id:1,settings:JSON.stringify(settings),result:JSON.stringify(rows)});
 assert.equal(run().items.find(i=>i.stage==='post').start.slice(0,10),'2026-07-03');
 rows[2].endtime='2026-07-02T17:30';
 assert.ok(run().missing.some(i=>i.stage==='post'));
 settings.postEnd='2026-12-07';assert.throws(run,/3 and 7 July/);
});
test('V3 removal and refill durations share the planning and review rules',()=>{
 const {makePlan}=require('./planner');
 const input={start:'2026-06-16',end:'2026-07-02',postEnd:'2026-07-07',crews:1,preMinutes:30,desiltMinutes:30,postMinutes:90,restMinutes:10,rechargeGap:195,sites:'A | 2026-06-16 07:00'};
 for(const [durationMode,mins] of [['min',[30,5,40,40,30,30,5,20]],['max',[35,10,45,45,35,35,10,30]]]){
  const plan=makePlan({...input,durationMode});
  assert.deepEqual(plan.events.filter(e=>/^(remove_|fill_)/.test(e.stage)).map(e=>e.minutes),mins);
 }
});
test('One confirmed worker cannot be scheduled at two sites at once',async()=>{
 const {checkAssignments}=require('./schedule-copies');
 const rows=['A','B'].map((location,i)=>({file:i+'.jpg',location,workers:'W-42',confirmed:true}));
 const p={id:7,result:JSON.stringify(rows)},db={all:async()=>[]};
 const items=rows.map((r,index)=>({index,site:r.location,block:'Hurda',start:'2026-06-18T09:00',end:'2026-06-18T10:00'}));
 const check=()=>checkAssignments({items,revision:'test'},p,db);
 assert.equal((await check()).blocked,true);
 items[1].start='2026-06-18T10:10';items[1].end='2026-06-18T11:30';
 const short=await check();assert.equal(short.blocked,false);assert.equal(short.workerChecks.issues[0].type,'review');
 items[1].start='2026-06-18T11:00';assert.equal((await check()).workerChecks.issues.length,0);
});
test('V3 storage survives a new archive connection and filters service ZIP by site',async t=>{
 const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'v3-unit-'));
 const sql=new DatabaseSync(':memory:');
 t.after(()=>{sql.close();fs.rmSync(dir,{recursive:true,force:true})});
 const db={local:true,run:(q,...a)=>sql.prepare(q).run(...a),all:(q,...a)=>sql.prepare(q).all(...a),get:(q,...a)=>sql.prepare(q).get(...a)};
 const root=path.join(dir,'site-audit'),b=Buffer.alloc(610000,5),sha=require('crypto').createHash('sha256').update(b).digest('hex');
 for(const folder of ['originals','previews'])fs.mkdirSync(path.join(root,folder),{recursive:true});
 fs.writeFileSync(path.join(root,'originals',sha),b);
 fs.writeFileSync(path.join(root,'previews',sha+'.jpg'),b.subarray(0,20));
 const refs=['A','B'].map((site,i)=>({id:String(i),block:'Hurda',activity:'Sampling',site,file:'photo.jpg',hold:'Repeated file',actual:'2026-06-17 11:05:23'}));
 fs.writeFileSync(path.join(root,'v3-index.json'),JSON.stringify({[sha]:refs}));
 const api=require('./project-archive');
 await api.publish(dir,db);await api.publish(dir,db);db.local=false;
 assert.deepEqual(await api.archive(dir,db).read(sha),b);
 const app=require('express')();require('./site-zip').install(app,dir,db);
 const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');t.after(()=>server.close());
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/rwhs/v3/site-zip?block=Hurda&site=A&service=Sampling&format=timeline');
 assert.equal(res.status,200);
 const zip=new (require('adm-zip'))(Buffer.from(await res.arrayBuffer()));
 const list=zip.readAsText('Planning/sequence.csv').split('\n');
 assert.equal(list.length,2);assert.match(list[1],/Hurda.*A.*Sampling/);
 assert.ok(zip.getEntry('Service report.xlsx'));
 const planned=await fetch('http://127.0.0.1:'+server.address().port+'/api/rwhs/v3/site-zip?block=Hurda&site=A&service=Sampling&format=planned-sequence');
 assert.equal(planned.status,200);
 const plannedZip=new (require('adm-zip'))(Buffer.from(await planned.arrayBuffer()));
 assert.ok(plannedZip.getEntry('Planning/sequence.csv'));
 assert.equal(plannedZip.readFile('Review/Shared/'+sha.slice(0,16)+'.jpg').compare(b),0);
});
