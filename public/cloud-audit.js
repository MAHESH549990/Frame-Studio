let groups=[],filtered=[],page=0;
const $=id=>document.getElementById(id), size=6;
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function record(r,sha){
 const card=node('div'),link=node('a'),img=node('img');
 link.href='/api/cloud-duplicates/photo/'+sha;link.target='_blank';link.rel='noopener';
 img.src='/api/rwhs/v3/preview/'+sha;img.alt='Photo from '+(r.site||'site');img.loading='lazy';
 link.append(img,'View full photo ↗');
 card.append(node('small','Block: '+(r.block||'Unknown')),link,node('h3',r.site||'Unknown site'),node('span','Service: '+(r.activity||'Unknown')),node('small','Record: '+r.id));
 return card
}
function render(){
 const block=$('block').value,q=$('search').value.trim().toLowerCase();
 filtered=groups.filter(g=>g.records.some(r=>(!block||r.block===block)&&(!q||[r.block,r.site,r.activity].join(' ').toLowerCase().includes(q))));
 const start=page*size;
 $('count').textContent=filtered.length?(start+1)+'–'+Math.min(start+size,filtered.length)+' of '+filtered.length+' groups':'No matching groups';
 $('prev').disabled=page===0;$('next').disabled=start+size>=filtered.length;
 $('matches').replaceChildren();
 for(const g of filtered.slice(start,start+size)){
  const article=node('article'),head=node('div',undefined,'heading'),body=node('div',undefined,'pair');
  head.append(node('strong',g.file||'Photo match'),node('span','Identical file · SHA-256','tag'));
  const correct=node('button','Create labelled correction');correct.dataset.correctionSha=g.sha;head.append(correct);
  for(const r of g.records)body.append(record(r,g.sha));
  article.append(head,body);$('matches').append(article)
 }
}
function load(x,title){
 groups=x;page=0;$('heading').textContent=title+' · '+x.length;
 const blocks=[...new Set(x.flatMap(g=>g.records.map(r=>r.block)).filter(Boolean))].sort();
 $('block').replaceChildren(new Option('All blocks',''),...blocks.map(b=>new Option(b,b)));
 $('search').value='';render()
}
async function get(url,options){const r=await fetch(url,options),v=await r.json();if(!r.ok)throw Error(v.error||'Request failed');return v}
$('block').onchange=$('search').oninput=()=>{page=0;render()};
$('prev').onclick=()=>{page--;render()};$('next').onclick=()=>{page++;render()};
$('check').onclick=async()=>{try{
 if(!$('zip').files[0])throw Error('Choose a ZIP first.');
 $('status').textContent='Checking…';$('check').disabled=true;
 const f=new FormData();f.append('source',$('zip').files[0]);
 const r=await get('/api/cloud-duplicates/check',{method:'POST',body:f});
 $('status').textContent=r.checked+' photos checked';load(r.groups,'Matching photos')
}catch(e){$('status').textContent=e.message}finally{$('check').disabled=false}};
get('/api/cloud-duplicates').then(r=>load(r.groups,'Saved cross-site matches')).catch(e=>$('status').textContent=e.message)
