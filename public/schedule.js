(()=>{

 const scope=$('zipScope'),block=$('zipBlock'),download=$('siteZip');
 const service=$('zipService');
 const site=$('previewSite'),feedback=$('photoFeedback');
 let photos=[],visible=[],cursor=0,serialZip=0;
 function more(){
  for(const r of visible.slice(cursor,cursor+24)){
   const card=document.createElement('a'),img=document.createElement('img');
   card.style.cssText='width:145px;display:grid;font-size:12px;overflow-wrap:anywhere';
   if(!r.sha){card.textContent='Photo unavailable · '+r.site+' · '+r.service+' #'+r.id;$('zipPhotos').append(card);continue}
   card.href=img.src=(r.recorded!==undefined?'/api/rwhs/v3/preview/':'/api/site-audit/workbook/preview/')+r.sha;
   img.onerror=()=>{img.hidden=true;card.removeAttribute('href');card.prepend(document.createTextNode('Photo unavailable · '))};
   card.onclick=e=>{e.preventDefault();if(img.hidden)return;
    $('zoomTitle').textContent=r.site+' · '+r.service+' #'+r.id;
    $('zoomPhoto').src=img.src;$('photoZoom').showModal()};
   img.style.cssText='width:145px;height:105px;object-fit:contain';img.loading='lazy';
   card.append(img,document.createTextNode(r.site+' · '+r.service+' #'+r.id));$('zipPhotos').append(card);
  }
  cursor+=24;$('zipMore').hidden=cursor>=visible.length;
 }
 $('zipMore').onclick=more;
 function refreshZip(){
  const all=scope.value==='all';
  download.href='/api/rwhs/v3/site-zip?'+new URLSearchParams({block:all?'all':block.value,format:$('zipFormat').value,service:all?'':service.value,site:all?'':site.value});
  download.textContent=all?'Download all blocks ZIP':service.value?'Download service ZIP':site.value?'Download site ZIP':'Download block ZIP';
  visible=photos.filter(p=>(!site.value||p.site===site.value)&&(!service.value||p.service===service.value));
  if(['excel-order','planned-sequence'].includes($('zipFormat').value))visible.sort((a,b)=>a.site.localeCompare(b.site)||(a.planned||'z').localeCompare(b.planned||'z')||a.id.localeCompare(b.id));
  feedback.textContent=all?'Choose Single Block to browse site photos.':site.value?'ZIP includes the selected site and service.':'Select a site and service to narrow the ZIP, or keep all sites.';
  if(['timeline','recorded-photos'].includes($('zipFormat').value)){
   visible.sort((a,b)=>a.site.localeCompare(b.site)||(a.recorded||'z').localeCompare(b.recorded||'z'));
   feedback.textContent+=' Sorted by workbook time. Printed photo stamps may differ.';
  }
  $('zipPreview').open=true;
  $('zipCount').textContent='Preview photos · '+visible.length+' records';
  if(!all&&$('zipFormat').value==='excel-order'){
   const available=new Set(visible.filter(p=>p.sha).map(p=>p.sha));
   const planned=visible.filter(p=>p.sha&&!p.hold).length;
   feedback.textContent=planned+' planned · '+(available.size-planned)+' unique photos for review · '+visible.filter(p=>!p.sha).length+' missing records';
   if(!available.size)download.removeAttribute('href');
  }
  $('zipPhotos').replaceChildren();cursor=0;more();
 }
 async function loadBlock(){
  const req=++serialZip,all=scope.value==='all';
  block.hidden=site.hidden=service.hidden=$('zipPreview').hidden=all;
  site.replaceChildren(new Option('All sites',''));
  $('zipPhotos').replaceChildren();$('zipCount').textContent='Loading photos…';
  service.replaceChildren(new Option('All services',''));photos=[];download.removeAttribute('href');
  if(!all){
   let list;
   try{list=await fetch('/api/rwhs/v3/photos?block='+encodeURIComponent(block.value)).then(r=>r.json());if(!Array.isArray(list))throw Error()}
   catch{if(req===serialZip){feedback.textContent='Could not load this block. Select it again or refresh.';$('zipPreview').hidden=true}return}
   if(req!==serialZip)return;
   photos=list.sort((a,b)=>a.seq.localeCompare(b.seq));
   for(const name of [...new Set(photos.map(p=>p.site))].sort())site.add(new Option(name,name));
  }
  site.onchange();
 }
 site.onchange=()=>{
  service.replaceChildren(new Option('All services',''));
  for(const name of new Set(photos.filter(p=>!site.value||site.value===p.site).map(p=>p.service)))service.add(new Option(name,name));
  refreshZip();
 };
 scope.onchange=block.onchange=loadBlock;
 service.onchange=$('zipFormat').onchange=refreshZip;
 fetch('/api/rwhs/v3/blocks').then(r=>{
  if(!r.headers.get('X-RWHS-Archive')?.includes('planned-sequence'))$('zipFormat').querySelector('[value="planned-sequence"]').remove();
  if(!r.headers.get('X-RWHS-Archive')?.includes('recorded-photos'))$('zipFormat').querySelector('[value="recorded-photos"]').remove();
  if(!r.headers.get('X-RWHS-Archive')?.includes('excel-order'))$('zipFormat').querySelector('[value="excel-order"]').remove();
  if(!r.headers.has('X-RWHS-Archive'))$('zipFormat').querySelector('[value="timeline"]').remove();
  return r.json();
 }).then(names=>{
  if(!Array.isArray(names)||!names.length)throw Error();
  if(!names.some(n=>n))throw Error();
  for(const name of names)block.add(new Option(name,name));
  loadBlock();$('blockExport').hidden=false;
 }).catch(()=>{$('blockExport').hidden=false;download.parentElement.hidden=true;feedback.textContent='Saved project unavailable. Check the project archive connection or upload a ZIP below.'});
 let serial=0,snapshot='',approved=null;
 const message=text=>$('planMessage').textContent=text;
 const options=()=>({anchor:$('planAnchor').value,speed:Number($('planSpeed').value),crews:Number($('planTeams').value),gap:Number($('planWait').value)});
 const state=()=>JSON.stringify([current?.id,options(),current?.rows.map(r=>r.form)]);
 function invalidate(){
  serial++;approved=null;$('planApproved').checked=false;$('planDownload').disabled=true;$('planConfirm').hidden=true;
  $('planRows').replaceChildren();message('Refresh suggestions after your changes.');
 }
 async function preview(initial=false){
  invalidate();if(!current)return;
  if(initial){
   $('planAnchor').value=(current.settings.start||'')+'T07:00';
   $('planTeams').value='4';$('planWait').value='195';
  }
  const request=serial,id=current.id;
  try{
   message('Building a schedule from the saved review…');
   if(!initial)await save();
   if(request!==serial||current?.id!==id)return;
   const signature=state();
   const data=await post('/api/rwhs/projects/'+id+'/schedule/preview',options());
   if(request!==serial||current?.id!==id||signature!==state())return;
   snapshot=signature;approved=data;
   message(data.items.length+' photos scheduled · '+data.missing.length+' skipped · Travel estimated from pond coordinates. Repeated photos of one stage share a time slot.');
   const target=$('planRows');
   const staff=data.workerChecks;
   if(staff){
    target.append(el('p',staff.count?staff.count+' worker assignments checked by confirmed ID.':'Worker check unavailable. Confirm worker IDs from attendance records.'));
    if(staff.issues.length)target.append(el('h3',data.blocked?'Worker overlap · review before confirming':'Check travel time'),
     table(['Worker','Proposed shift','Other site','Other record','Check'],staff.issues.map(i=>[i.id,i.location+' · '+i.time,i.otherSite,i.otherFile,i.message])));
   }
   target.append(el('p',data.assumptions));
   if(data.daily?.length){
    const cap=el('details');cap.append(el('summary','Daily capacity · '+data.daily.filter(d=>!d.withinRange).length+' days need review'),
     table(['Work day','Desilting slots','Filter media slots','8–12 per day'],data.daily.map(d=>[d.date,d.desilting,d.filterMedia,d.withinRange?'OK':'Review'])));
    target.append(cap);
   }
   if(data.trips.length){
    target.append(el('h3','Planned transfers'),table(['From','To','Team','Departure','Arrival','Direct km','Travel min'],data.trips.map(t=>[t.from,t.to,t.crew,t.start.replace('T',' '),t.end.replace('T',' '),t.distanceKm??'Unknown',t.minutes])));
   }
   if(data.warnings.length){
    const notes=el('details');notes.append(el('summary',data.warnings.length+' schedule warnings'));
    for(const w of data.warnings)notes.append(el('p',w));target.append(notes);
   }
   const fmt=s=>s?s.replace('T',' '):'—';
   const list=[...data.items,...data.missing].map(i=>{
    const link=el('button',i.file);link.className='smallButton';link.onclick=()=>showPhoto(i.index);
    return [link,[i.group,i.block,i.site,i.structure].filter(Boolean).join(' / '),readable(i.stage),fmt(i.observed),fmt(i.recorded),i.reason||fmt(i.start),fmt(i.end)];
   });
   target.append(table(['Source photo','Group / block / site / RWHS','Activity','Photo time','Recorded start','Planned start','Planned end'],list));
   $('planConfirm').hidden=!data.items.length||!!data.blocked;
  }catch(e){if(request===serial)message(e.message)}
 }
 window.previewSchedule=preview;
 $('planUpdate').onclick=()=>preview();
 $('planApproved').onchange=()=>{$('planDownload').disabled=!$('planApproved').checked};
 $('review').addEventListener('input',e=>{if(!['planApproved','photoOrder','mappingFile','mappingSource'].includes(e.target.id))invalidate()});
 $('planDownload').onclick=async()=>{
  if(!approved||!$('planApproved').checked||snapshot!==state())return invalidate();
  const id=current.id,request=serial;
  $('planDownload').disabled=true;message('Packing original photos with planned filenames. Keep this page open.');
  try{
   const response=await fetch('/api/rwhs/projects/'+id+'/schedule/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...options(),revision:approved.revision,confirmed:true})});
   if(!response.ok)throw Error((await response.json()).error);
   const blob=await response.blob();
   if(request!==serial||snapshot!==state()||!$('planApproved').checked)return;
   const link=el('a');link.href=URL.createObjectURL(blob);link.download='planning-copies-'+id+'.zip';link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),60000);
   message('ZIP prepared. See planned-sequence.csv for proposed times and skipped photos.');
  }catch(e){if(request===serial)message(e.message)}
  finally{if(request===serial){$('planApproved').checked=false;$('planDownload').disabled=true}}
 };
})();
