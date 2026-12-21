(()=>{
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
   target.append(el('p',data.assumptions));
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
   $('planConfirm').hidden=!data.items.length;
  }catch(e){if(request===serial)message(e.message)}
 }
 window.previewSchedule=preview;
 $('planUpdate').onclick=()=>preview();
 $('planApproved').onchange=()=>{$('planDownload').disabled=!$('planApproved').checked};
 $('review').addEventListener('input',e=>{if(!['planApproved','photoOrder','mappingFile','mappingSource'].includes(e.target.id))invalidate()});
 $('planDownload').onclick=async()=>{
  if(!approved||!$('planApproved').checked||snapshot!==state())return invalidate();
  const id=current.id,request=serial;
  $('planDownload').disabled=true;message('Preparing labelled copies. Keep this page open.');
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
