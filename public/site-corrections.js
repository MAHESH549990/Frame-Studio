(()=>{
 const base='/api/site-corrections';
 const dialog=document.createElement('dialog');
 dialog.id='correctionDialog';
 dialog.style.cssText='width:min(95vw,580px);max-height:90vh;overflow:auto';
 dialog.innerHTML=`<form method="dialog"><button>Close</button></form>
 <h2>Labelled photo correction</h2>
 <p>The original photo and its recorded timestamp stay unchanged. The exported copy includes a clearly marked planning area.</p>
 <form id="correctionForm">
 <label>Block / Site / Activity<select id="correctionSource" required></select></label>
 <p id="correctionRecorded"></p>
 <label>Planned date<input id="correctionDate" type="date" required></label>
 <label>Planned time<input id="correctionTime" type="time" required></label>
 <label>Correction reason<textarea id="correctionReason" maxlength="1000" required rows="3"></textarea></label>
 <button id="correctionSave">Save labelled copy</button>
 </form><p id="correctionStatus" role="status"></p>
 <h3>Correction history</h3><div id="correctionHistory"></div>`;
 document.body.append(dialog);
 const $=id=>document.getElementById('correction'+id);
 let sha='',records=[],generation=0;
 async function request(url,options){
  const r=await fetch(url,options),data=await r.json().catch(()=>({error:'Request failed.'}));
  if(!r.ok)throw Error(data.error||'Request failed.');return data;
 }
 function select(){
  const r=records.find(x=>String(x.id)===$('Source').value);
  $('Recorded').textContent='Workbook recorded time: '+(r?.recorded||'Unavailable');
  const m=String(r?.planned||'').match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)/);
  $('Date').value=m?.[1]||'';$('Time').value=m?.[2]||'';
 }
 async function history(token){
  const list=await request(base+'/history/'+sha);
  if(token!==generation)return;
  $('History').replaceChildren();
  if(!list.length){$('History').textContent='No saved corrections.';return;}
  for(const item of list){
   const p=document.createElement('p'),link=document.createElement('a');
   p.textContent=[item.plannedDate,item.plannedTime,item.reason,item.created].join(' · ')+' ';
   link.href=base+'/copy/'+item.id;link.textContent='Download copy';p.append(link);$('History').append(p);
  }
 }
 document.addEventListener('click',async e=>{
  const button=e.target.closest('[data-correction-sha]');if(!button)return;
  sha=button.dataset.correctionSha;const token=++generation;
  records=[];$('Source').replaceChildren();$('Reason').value='';$('Status').textContent='Loading source…';$('History').replaceChildren();$('Save').disabled=true;
  dialog.showModal();
  try{
   const data=await request(base+'/sources/'+sha);if(token!==generation)return;
   records=data.records;
   for(const r of records)$('Source').add(new Option([r.block,r.site,r.activity,'#'+r.id].join(' / '),r.id));
   select();$('Save').disabled=!records.length;$('Status').textContent=records.length?'':'No project mapping found for this photo.';
   await history(token);
  }catch(err){if(token===generation)$('Status').textContent=err.message;}
 });
 $('Source').onchange=select;
 $('Form').onsubmit=async e=>{
  e.preventDefault();const token=generation;$('Save').disabled=true;$('Status').textContent='Saving copy…';
  try{
   await request(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha,recordId:$('Source').value,date:$('Date').value,time:$('Time').value,reason:$('Reason').value})});
   if(token!==generation)return;
   $('Status').textContent='Labelled copy saved. Download it from history.';$('Reason').value='';await history(token);
  }catch(err){if(token===generation)$('Status').textContent=err.message;}
  finally{if(token===generation)$('Save').disabled=!records.length;}
 };
})();
