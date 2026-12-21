const test=require('node:test'),assert=require('node:assert/strict');
const {audit,minute}=require('./sequence-audit');
const row=(id,activity,actual,extra={})=>({id,activity,actual,block:'B',site:'S',structure:'1',sha:'abc',...extra});
test('validates timestamps without using the local timezone',()=>{
 assert.equal(minute('2026-02-30 09:00'),null);
 assert.equal(minute('2026-06-15 09:00'),Date.parse('2026-06-15T09:00Z'));
});
test('checks order within structures and flags early post surveys',()=>{
 const [b]=audit([row(1,'Pre Survey','2026-06-16 10:00'),row(2,'Shaft Cleaning','2026-06-15 10:00'),row(3,'Post Survey','2026-06-16 12:00')]);
 assert.equal(b.groups,1);assert.equal(b.conflicts,1);assert.equal(b.postWarnings,1);
});
test('missing identity and isolated stages remain unassessed',()=>{
 const [b]=audit([row(1,'Pre Survey','2026-06-15 10:00'),row(2,'Shaft Cleaning','2026-06-16 10:00',{structure:'2'}),row(3,'Pre Survey','bad')]);
 assert.equal(b.groups,0);assert.equal(b.unassessed,3);
});
test('different sites are never combined',()=>{
 const [b]=audit([row(1,'Pre Survey','2026-06-15 10:00'),row(2,'Shaft Cleaning','2026-06-16 10:00',{site:'Other'})]);
 assert.equal(b.groups,0);
});
