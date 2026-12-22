const $=id=>document.getElementById(id);
let page=0,total=0,token=0,optionsToken=0;
function options(select,values,all,previous=''){
 select.replaceChildren(new Option(all,''));
 for(const v of values)select.add(new Option(v,v));
 if(values.includes(previous))select.value=previous;
}
async function get(url){const r=await fetch(url);if(!r.ok)throw Error('Could not load the catalog.');return r.json();}
function node(tag,text){const n=document.createElement(tag);n.textContent=text||'';return n;}
async function filters(resetBlock=false){
 const t=++optionsToken;
 const q=new URLSearchParams({block:$('block').value,site:$('site').value});
 try{
  const data=await get('/api/v6-photos/options?'+q);if(t!==optionsToken)return;
  if(resetBlock){options($('block'),data.blocks,'Select a block');$('block').value=data.blocks[0]||'';return filters();}
  options($('site'),data.sites,'All sites',$('site').value);
  if(q.get('site')!==$('site').value)return filters();
  options($('activity'),data.activities,'All activities',$('activity').value);
  await load();
 }catch(e){$('status').textContent=e.message;}
}
async function copy(url,input){
 try{await navigator.clipboard.writeText(url);$('status').textContent='Photo URL copied.';}
 catch{input.focus();input.select();$('status').textContent='URL selected. Copy it manually.';}
}
async function load(){
 const t=++token;
 if(!$('block').value){$('records').replaceChildren();$('status').textContent='Select a block.';return;}
 $('status').textContent='Loading photos…';
 const q=new URLSearchParams({block:$('block').value,site:$('site').value,activity:$('activity').value,id:$('record').value.trim(),page});
 try{
  const data=await get('/api/v6-photos?'+q);if(t!==token)return;
  total=data.total;const list=$('records');list.replaceChildren();
  for(const r of data.records){
   const card=node('section');card.className='v6row';
   const imageArea=node('div');
   if(r.preview){
    const a=node('a');a.href='/api/v6-photos/'+encodeURIComponent(r.id)+'/photo?full=1';a.target='_blank';a.rel='noopener';
    const img=document.createElement('img');img.src='/api/v6-photos/'+encodeURIComponent(r.id)+'/photo';img.alt='Photo for record '+r.id;img.loading='lazy';a.append(img);imageArea.append(a);
   }else imageArea.append(node('p','No verified archive match'));
   const details=node('div');
   details.append(node('strong',r.activity+' · Record '+r.id),node('p',r.block+' / '+r.site),
    node('p','Recorded photo time (workbook J, unverified): '+(r.recordedAt||'—')),
    node('p','Workbook M/N: '+(r.plannedDate||'—')+' '+(r.plannedTime||'—')),
    node('p','Columns: '+r.dateHeader+' / '+r.timeHeader),node('p','Filename (Z): '+(r.filename||'—')));
   if(r.sequenceWarning)details.append(node('p','⚠ '+r.sequenceWarning));
   else if(/^recharge test$/i.test(r.activity)&&!r.structure)details.append(node('p','⚠ Structure is missing. Recharge sequence cannot be checked automatically.'));
   if(r.preview){
    const liveUrl=new URL('/api/v6-photos/'+encodeURIComponent(r.id)+'/photo?full=1',location.origin).href;
    const input=document.createElement('input');input.className='v6url';input.readOnly=true;input.value=liveUrl;input.setAttribute('aria-label','Live archive photo URL');
    const button=node('button','Copy live link');button.onclick=()=>copy(liveUrl,input);
    const link=node('a','Open live photo');link.href=liveUrl;link.target='_blank';link.rel='noopener noreferrer';
    details.append(input,button,link);
   }
   if(r.url){
    const link=node('a','Open original source');link.href=r.url;link.target='_blank';link.rel='noopener noreferrer';details.append(link);
   }
   card.append(imageArea,details);list.append(card);
  }
  $('status').textContent=total+' records · Sorted by workbook M/N time within each site. Missing times appear last. Check column labels for simulated values.';
  $('page').textContent=total?'Page '+(page+1)+' of '+Math.ceil(total/30):'No records';
  for(const id of ['prev','prevBottom'])$(id).disabled=page===0;
  for(const id of ['next','nextBottom'])$(id).disabled=(page+1)*30>=total;
 }catch(e){if(t===token)$('status').textContent=e.message;}
}
$('block').onchange=()=>{page=0;$('site').value='';$('activity').value='';filters();};
$('site').onchange=()=>{page=0;$('activity').value='';filters();};
$('activity').onchange=()=>{page=0;load();};
let timer;$('record').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{page=0;load();},250);};
for(const id of ['prev','prevBottom'])$(id).onclick=()=>{if(page>0){page--;load();}};
for(const id of ['next','nextBottom'])$(id).onclick=()=>{if((page+1)*30<total){page++;load();}};
filters(true);
