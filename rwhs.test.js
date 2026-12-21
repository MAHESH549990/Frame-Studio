const test=require('node:test');
const assert=require('node:assert/strict');
const {makePlan}=require('./planner');
const {validate}=require('./rwhs');

const input={start:'2026-06-15',end:'2026-07-03',postEnd:'2026-07-07',travel:'auto',crews:1,
 preMinutes:30,desiltMinutes:30,postMinutes:90,restMinutes:10,
 sites:'A | 2026-06-15 07:00 | 25 | 74\nB | 2026-06-15 08:00 | 26 | 74'};
test('Planning travel is bounded, repeatable and independent of optional distance',()=>{
 const {events}=makePlan(input);
 assert.deepEqual(makePlan(input).events,events);
 const trips=events.filter(e=>e.stage==='travel');
 assert.ok(trips.length);
 assert.ok(trips.every(t=>t.minutes>=40&&t.minutes<=60&&Math.abs(t.distanceKm-111.19)<0.02));
 for(const id of ['A','B']){
  const day=stage=>events.find(e=>e.structure===id&&e.stage===stage).start.slice(0,10);
  assert.ok(day('post')>day('fill_sand'));
 }
 assert.throws(()=>makePlan({...input,routes:'A | B | 61'}));
 assert.throws(()=>makePlan({...input,travel:70}));
 const manual=makePlan({...input,sites:input.sites.split('\n').map(s=>s.split(' | ').slice(0,2).join(' | ')).join('\n'),routes:'B | A | 55'});
 assert.ok(manual.events.filter(e=>e.stage==='travel').every(e=>e.minutes===55&&e.distanceKm===null));
});
const event={file:'a',stage:'pre',team:'1',confirmed:true,structure:'A',block:'Block',location:'X',time:'2026-06-15T08:00',endtime:'2026-06-15T09:00'};
test('Review checks only recorded teams, keeps idle gaps separate and checks last work date',()=>{
 const second={...event,file:'b',location:'Y',time:'2026-06-15T08:30',endtime:'2026-06-15T09:45'};
 const messages=other=>validate([event,other]).map(i=>i.message).join(' ');
 assert.match(messages(second),/overlapping/);
 assert.doesNotMatch(messages({...second,team:'2'}),/overlapping/);
 assert.doesNotMatch(messages({...second,photoOnly:true}),/overlapping/);
 assert.match(messages({...second,time:'2026-06-15T09:10'}),/only 10 min/);
 assert.doesNotMatch(messages({...second,time:'2026-06-15T10:30',endtime:'2026-06-15T11:00'}),/travel/);
 const work={...event,stage:'fill_sand',time:'2026-06-16T09:00',endtime:'2026-06-16T09:20'};
 const post={...work,stage:'post',structure:'B',time:'2026-06-16T11:00',endtime:'2026-06-16T12:30'};
 assert.ok(validate([event,work,post]).some(r=>r.message.includes('last site work')));
});
test('Shaft cleaning precedes removal. Recharge waits for completed refill and post follows on a later date',()=>{
 for(const rechargeGap of [120,1440]){
  const {events}=makePlan({...input,sites:'A | 2026-06-15 07:00',rechargeGap});
  const at=stage=>events.find(e=>e.stage===stage);
  assert.ok(at('cleaning').end<=at('remove_sand').start);
  assert.ok(at('rest').start===at('remove_sand').end);
  assert.equal((Date.parse(at('recharge_test').start)-Date.parse(at('fill_sand').end))/60000,rechargeGap);
  assert.ok(at('post').start.slice(0,10)>at('recharge_test').end.slice(0,10));
 }
 const last=makePlan({...input,sites:'A | 2026-07-03 07:00',rechargeGap:1440});
 assert.equal(last.events.some(e=>e.stage==='post'),false);
 assert.ok(last.warnings.some(w=>w.includes('no recharge test')));
});
test('Test gap is measured from completion, not start. Do not combine structures.',()=>{
 const {inferStage}=require('./rwhs');
 assert.equal(inferStage('Block/Site/Activities/Recharge Test/RWHS 3/1.jpg'),'recharge_test');
 const sample=makePlan({...input,sites:'A | 2026-06-15 07:00'}).events.filter(e=>e.stage!=='rest').map(e=>({...event,stage:e.stage,time:e.start,endtime:e.end,file:e.stage}));
 const recharge=sample.find(r=>r.stage==='recharge_test');
 const checks=()=>validate(sample).filter(i=>i.file==='recharge_test');
 assert.deepEqual(checks(),[]);
 recharge.time=new Date(Date.parse(recharge.time+'Z')-60000).toISOString().slice(0,16);
 assert.ok(checks().some(i=>i.type==='conflict'&&i.message.includes('119 min')));
 recharge.structure='B';
 assert.ok(checks().some(i=>i.message.includes('prerequisites missing')));
});
