(()=>{
 const base='/api/site-corrections';
 const dialog=document.createElement('dialog');
 dialog.id='correctionDialog';
 dialog.style.cssText='width:min(95vw,850px);max-height:90vh;overflow:auto';
 dialog.innerHTML=`<form method="dialog"><button>Close</button></form>
 <h2>Labelled photo correction</h2>
 <p>Select the complete original timestamp panel. The original panel stays unchanged. A labelled planning header is placed directly above it.</p>
 <form id="correctionForm">
 <label>Block / Site / Activity<select id="correctionSource" required></select></label>
 <p id="correctionRecorded"></p>
 <label>Drag around the entire timestamp panel</label>
 <div id="correctionSurface" style="position:relative;touch-action:none;line-height:0;cursor:crosshair">
 <img id="correctionPhoto" alt="Original photo for selecting the timestamp panel" draggable="false" style="display:block;width:100%;height:auto;user-select:none">
 <div id="correctionBox" hidden style="position:absolute;pointer-events:none;border:2px solid #ffcc22;background:#ffcc2222"></div></div>
 <p id="correctionPanelInfo" role="status">Select the panel on the photo.</p>
 <label>Planned date<input id="correctionDate" type="date" required></label>
 <label>Planned time<input id="correctionTime" type="time" required></label>
 <label>Correction reason<textarea id="correctionReason" maxlength="1000" required rows="3"></textarea></label>
 <button id="correctionSave">Save labelled copy</button>
 </form><p id="correctionStatus" role="status"></p>
 <h3>Correction history</h3><div id="correctionHistory"></div>`;
 document.body.append(dialog);
 const $=id=>document.getElementById('correction'+id);
 let sha='',records=[],generation=0,panel=null,drag=null;
 const picker=document.createElement('dialog');
 picker.style.cssText='width:min(95vw,760px);max-height:90vh;overflow:auto';
 picker.innerHTML=`<form method="dialog"><button>Close</button></form>
 <h2>Choose a photo to correct</h2>
 <form id="correctionSearchForm"><label>Search Block, Site or Activity<input id="correctionSearch" type="search"></label>
 <button>Search photos</button></form><p id="correctionCatalogStatus" role="status"></p>
 <div id="correctionCatalog" style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(140px,1fr))"></div>
 <div class="actions"><button id="correctionPrev" type="button">Previous</button><button id="correctionNext" type="button">Next</button></div>`;
 document.body.append(picker);
 const openPicker=document.createElement('button');openPicker.type='button';openPicker.textContent='Create labelled correction';
 openPicker.style.margin='12px 0';document.querySelector('main')?.prepend(openPicker);
 let catalogPage=0,catalogQuery='',catalogRequest=0;
 async function catalog(){
  const token=++catalogRequest;
  $('CatalogStatus').textContent='Loading photos…';$('Catalog').replaceChildren();
  $('Prev').disabled=$('Next').disabled=true;
  try{
   const data=await request(base+'/catalog?'+new URLSearchParams({q:catalogQuery,page:catalogPage}));
   if(token!==catalogRequest)return;
   $('CatalogStatus').textContent=data.total+' matching records';
   for(const r of data.records){
    const b=document.createElement('button'),img=document.createElement('img'),label=document.createElement('span');
    b.type='button';b.style.cssText='display:grid;gap:6px;text-align:left;overflow-wrap:anywhere';
    img.src=base+'/source-photo/'+r.sha+'?preview=1';img.alt='';img.style.cssText='width:100%;height:80px;object-fit:contain';
    label.textContent=[r.block,r.site,r.activity,'#'+r.id].join(' / ');
    b.append(img,label);b.dataset.correctionSha=r.sha;b.dataset.recordId=r.id;
    b.addEventListener('click',()=>picker.close());$('Catalog').append(b);
   }
   $('Prev').disabled=catalogPage===0;$('Next').disabled=(catalogPage+1)*30>=data.total;
  }catch(e){if(token===catalogRequest)$('CatalogStatus').textContent=e.message+' Restart the local server if it is running an older version.';}
 }
 openPicker.onclick=()=>{picker.showModal();catalogPage=0;catalogQuery=$('Search').value.trim();catalog();};
 $('SearchForm').onsubmit=e=>{e.preventDefault();catalogPage=0;catalogQuery=$('Search').value.trim();catalog();};
 $('Prev').onclick=()=>{catalogPage--;catalog();};$('Next').onclick=()=>{catalogPage++;catalog();};
 function clearPanel(){
  panel=null;drag=null;$('Box').hidden=true;$('PanelInfo').textContent='Select the panel on the photo.';
 }
 function point(e){
  const im=$('Photo'),r=im.getBoundingClientRect();
  return {x:Math.max(0,Math.min(im.naturalWidth,(e.clientX-r.left)*im.naturalWidth/r.width)),
   y:Math.max(0,Math.min(im.naturalHeight,(e.clientY-r.top)*im.naturalHeight/r.height))};
 }
 function draw(a,b){
  const im=$('Photo'),left=Math.round(Math.min(a.x,b.x)),top=Math.round(Math.min(a.y,b.y));
  const width=Math.round(Math.max(a.x,b.x))-left,height=Math.round(Math.max(a.y,b.y))-top;
  const box=$('Box');box.hidden=false;
  Object.assign(box.style,{left:100*left/im.naturalWidth+'%',top:100*top/im.naturalHeight+'%',
   width:100*width/im.naturalWidth+'%',height:100*height/im.naturalHeight+'%'});
  return {left,top,width,height};
 }
 $('Surface').onpointerdown=e=>{
  if(!$('Photo').naturalWidth||!$('Photo').complete)return;
  e.preventDefault();panel=null;drag=point(e);$('Surface').setPointerCapture(e.pointerId);draw(drag,drag);
 };
 $('Surface').onpointermove=e=>{if(drag)draw(drag,point(e));};
 $('Surface').onpointerup=e=>{
  if(!drag)return;
  const p=draw(drag,point(e));drag=null;
  if(p.width<240||p.height<100){clearPanel();$('PanelInfo').textContent='Select the full panel, at least 240 × 100 image pixels.';return;}
  panel=p;$('PanelInfo').textContent='Selected panel: '+p.width+' × '+p.height+' pixels.';
 };
 $('Surface').onpointercancel=clearPanel;
 async function request(url,options){
  const r=await fetch(url,options),data=await r.json().catch(()=>({error:'Request failed.'}));
  if(!r.ok)throw Error(data.error||'Request failed.');return data;
 }
 function select(){
  const r=records.find(x=>String(x.id)===$('Source').value);
  $('Recorded').textContent='Workbook recorded time: '+(r?.recorded||'Unavailable')+
   (r?.planSource?' · '+r.planSource:'')+(r?.planFlags?.length?' · Review: '+r.planFlags.join('; '):'');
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
  clearPanel();$('Photo').src=base+'/source-photo/'+sha;
  records=[];$('Source').replaceChildren();$('Reason').value='';$('Status').textContent='Loading source…';$('History').replaceChildren();$('Save').disabled=true;
  dialog.showModal();
  try{
   const data=await request(base+'/sources/'+sha);if(token!==generation)return;
   records=data.records;
   for(const r of records)$('Source').add(new Option([r.block,r.site,r.activity,'#'+r.id].join(' / '),r.id));
   if(button.dataset.recordId)$('Source').value=button.dataset.recordId;
   select();$('Save').disabled=!records.length;$('Status').textContent=records.length?'':'No project mapping found for this photo.';
   await history(token);
  }catch(err){if(token===generation)$('Status').textContent=err.message;}
 });
 $('Source').onchange=select;
 $('Form').onsubmit=async e=>{
  e.preventDefault();if(!panel){$('Status').textContent='Select the original timestamp panel first.';return;}
  const token=generation;$('Save').disabled=true;$('Status').textContent='Saving copy…';
  try{
   await request(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha,recordId:$('Source').value,date:$('Date').value,time:$('Time').value,reason:$('Reason').value,panel})});
   if(token!==generation)return;
   $('Status').textContent='Labelled copy saved. Download it from history.';$('Reason').value='';await history(token);
  }catch(err){if(token===generation)$('Status').textContent=err.message;}
  finally{if(token===generation)$('Save').disabled=!records.length;}
 };
})();
