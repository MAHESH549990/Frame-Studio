const el=id=>document.getElementById(id);
let blocks=[],limit=30;
function node(tag,text){const n=document.createElement(tag);n.textContent=text??'';return n;}
function render(){
 const body=el('summary');body.replaceChildren();
 for(const b of blocks){
  const tr=node('tr');for(const v of [b.block,b.records,b.groups,b.conflicts,b.postWarnings,b.unassessed])tr.append(node('td',v));
  body.append(tr);
 }
 const selected=el('block').value;
 const issues=blocks.filter(b=>!selected||b.block===selected).flatMap(b=>b.issues.map(i=>({...i,block:b.block})));
 const list=el('issues');list.replaceChildren();
 for(const i of issues.slice(0,limit)){
  const card=node('section');card.className='sequenceCard';
  card.append(node('strong',i.type),node('p',i.block+' · '+i.site+(i.structure?' · Structure '+i.structure:'')));
  for(const e of [i.earlierStage,i.laterStage])if(e)card.append(node('p',e.activity+' · '+e.time+' · Record '+e.id));
  list.append(card);
 }
 if(!issues.length)list.append(node('p','No warnings in this selection. Unassessed records still need review.'));
 el('more').hidden=issues.length<=limit;
}
async function load(){
 el('status').textContent='Checking archive…';
 try{
  const r=await fetch('/api/sequence-audit');if(!r.ok)throw Error();
  blocks=(await r.json()).blocks;
  el('block').replaceChildren(new Option('All blocks',''),...blocks.map(b=>new Option(b.block,b.block)));
  el('status').textContent='Recorded times checked. Warnings are not proof of work timing.';
  limit=30;render();
 }catch{el('status').textContent='Could not load the archive. Check that the server is running.';}
}
el('refresh').onclick=load;el('block').onchange=()=>{limit=30;render();};
el('more').onclick=()=>{limit+=30;render();};load();
