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
