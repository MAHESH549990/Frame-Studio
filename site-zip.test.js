const test=require('node:test'),assert=require('node:assert/strict');
const {checkOrder}=require('./site-zip');
test('planned recharge waits for cleaning and media completion',()=>{
 const r=(id,activity,start,end)=>({id,block:'B',site:'S',structure:'1',activity,proposedStart:'2026-06-16T'+start,proposedEnd:'2026-06-16T'+end});
 const rows=[r('1','Shaft Cleaning','08:00','08:25'),r('2','Filter Media Pouring - Sand','09:00','09:25'),r('3','Recharge Test','10:00','10:15')];
 assert.equal(checkOrder(rows,new Map()).get('3'),'Recharge wait under 2 hours');
 rows[2].proposedStart='2026-06-16T11:25';rows[2].proposedEnd='2026-06-16T11:40';
 assert.equal(checkOrder(rows,new Map()).has('3'),false);
});
test('post survey follows final work on a later day',()=>{
 const rows=['Pre Survey','Desilting','Post Survey'].map((activity,i)=>({id:String(i),block:'B',site:'S',structure:'1',activity,proposedStart:'2026-06-16T08:00',proposedEnd:'2026-06-16T09:00'}));
 assert.equal(checkOrder(rows,new Map()).get('2'),'Check post survey timing');
});
