const test=require('node:test'),assert=require('node:assert/strict');
const {matches,compareRecords,rechargeWarnings,recordedTime}=require('./v6-photo-browser');
test('matches only the same source path and block, site and activity',()=>{
 const c={url:'https://fmr.gdcgwms.com/geo/uploads/a/b.jpg',block:'B',site:'S',activity:'Sampling'};
 const r={sha:'a'.repeat(64),file:'uploads/a/b.jpg',block:'B',site:'S',activity:'Sampling'};
 assert.equal(matches(c,r),true);
 assert.equal(matches(c,{...r,site:'Other'}),false);
 assert.equal(matches({...c,url:'https://other.example/geo/uploads/a/b.jpg'},r),false);
 assert.equal(matches(c,{...r,file:'uploads/a/c.jpg'}),false);
 assert.equal(matches(c,{...r,sha:''}),false);
});
test('uses workbook chronology within each site and leaves missing timestamps last',()=>{
 const rows=[
  {id:'2',block:'B',site:'S',plannedDate:'2026-06-16',plannedTime:'12:00:00',order:'1'},
  {id:'1',block:'B',site:'S',plannedDate:'2026-06-15',plannedTime:'12:00:00',order:'99'},
  {id:'3',block:'B',site:'S',recordedAt:''}
 ];
 assert.deepEqual(rows.sort(compareRecords).map(x=>x.id),['1','2','3']);
 assert.equal(recordedTime('2026-02-30 12:00'),null);
});
test('flags recharge before cleaning and missing evidence for matching structures',()=>{
 const base={block:'B',site:'S',structure:'1',shaft:'1'};
 const rows=[
  {...base,id:'1',activity:'Recharge Test',plannedDate:'2026-06-15',plannedTime:'09:00'},
  {...base,id:'2',activity:'Shaft Cleaning',plannedDate:'2026-06-15',plannedTime:'10:00'},
  {...base,id:'3',activity:'Filter Media Removal',plannedDate:'2026-06-15',plannedTime:'10:30'},
  {...base,id:'4',structure:'2',activity:'Recharge Test',plannedDate:'2026-06-16',plannedTime:'10:00'}
 ];
 const result=rechargeWarnings(rows);
 assert.match(result.get('1'),/before-work recharge test/);
 assert.match(result.get('4'),/missing/);
});
