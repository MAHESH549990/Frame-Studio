const $=id=>document.getElementById(id);
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
let current=null;
function status(text){$('plannerStatus').textContent=text;}
async function api(url,options={}){
 const r=await fetch(url,options);let data;
 try{data=await r.json();}catch{throw Error('Unable to read server response.');}
 if(!r.ok)throw Error(data.error||'Request failed.');return data;
}
const post=(url,data)=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
async function list(){
 const plans=await api('/api/rwhs/plans');$('savedPlans').replaceChildren(new Option('Select a plan',''));
 for(const plan of plans)$('savedPlans').add(new Option(plan.name+' · '+new Date(plan.created).toLocaleDateString(),plan.id));
 const reviews=await api('/api/rwhs/projects');$('reviewProjects').replaceChildren(new Option('Select a review',''));
 for(const review of reviews)$('reviewProjects').add(new Option(review.name,review.id));
}
async function enter(){
 try{
  $('planPicker').hidden=$('plannerWorkspace').hidden=false;
  $('plannerEditor').hidden=false;$('savePlan').hidden=false;await list();
 }catch(error){status(error.message);}
}
function table(headers,rows){
 const wrap=el('div');wrap.className='tableWrap';const t=el('table'),h=el('thead'),hr=el('tr');
 for(const title of headers)hr.append(el('th',title));h.append(hr);t.append(h);
 const body=el('tbody');for(const values of rows){const row=el('tr');for(const value of values)row.append(el('td',String(value??'')));body.append(row);}t.append(body);wrap.append(t);return wrap;
}
function show(input,result,saved=false){
 current={input,result,saved};$('planResult').hidden=false;$('planWarnings').replaceChildren();
 for(const warning of result.warnings)$('planWarnings').append(el('p',warning));
 if(!result.rechargeGap)$('planWarnings').prepend(el('p',saved?'Earlier planning rules. Generate a new plan to include the recharge wait.':'Restart Frame Studio to apply cleaning and recharge rules. This preview uses earlier rules.'));
 $('planDaily').replaceChildren(table(['Date','Desilting','Filter media','Daily range'],result.daily.map(d=>[d.date,d.desilting,d.filterMedia,d.withinRange?'Within 8–12':'Review count'])));
 $('planEvents').replaceChildren(table(['Planned start','Planned end','Structure','Team','Activity','Minutes','Distance (km)'],result.events.map(e=>[e.start.replace('T',' '),e.end.replace('T',' '),e.structure,e.crew,e.stage.replaceAll('_',' '),e.minutes,e.distanceKm??'—'])));
 $('planAssumptions').textContent=result.assumptions;
 $('savePlan').disabled=saved||!result.rechargeGap;
}
$('example').onclick=()=>{
 const f=$('planForm').elements;f.start.value='2026-06-16';f.end.value='2026-07-02';f.postEnd.value='2026-07-07';f.crews.value=4;f.travel.value='60';f.routes.value='';
 f.sites.value=Array.from({length:8},(_,i)=>'S'+(i+1)+' | 2026-06-16 07:00').join('\n');
 status('Example inputs loaded. Change them to match your planning needs.');
};
$('planForm').onsubmit=async event=>{
 event.preventDefault();const input=Object.fromEntries(new FormData(event.target));
 try{const result=await post('/api/rwhs/plans/preview',input);show(input,result);status('Planned sequence generated.');$('planResult').scrollIntoView({block:'start'});}
 catch(error){
  status(input.travel==='auto'&&error.message.includes('valid travel')?'Restart Frame Studio for automatic travel estimates.':error.message);
  $('plannerStatus').scrollIntoView({block:'nearest'});
 }
};
$('savePlan').onclick=async()=>{
 if(!current)return;
 try{const saved=await post('/api/rwhs/plans',current.input);current.saved=true;$('savePlan').disabled=true;await list();if(saved.id)$('savedPlans').value=saved.id;status('Plan saved.');}
 catch(error){status(error.message);}
};
$('savedPlans').onchange=async()=>{
 const id=$('savedPlans').value;if(!id)return;
 try{
  const plan=await api('/api/rwhs/plans/'+id);
  $('planForm').reset();
  for(const [key,value] of Object.entries(plan.input)){const field=$('planForm').elements.namedItem(key);if(field)field.value=value;}
  if(!$('planForm').elements.travel.value)$('planForm').elements.travel.value='auto';
  show(plan.input,plan.result,true);status('Saved plan opened.');$('planResult').scrollIntoView({block:'start'});
 }catch(error){status(error.message);}
};
$('comparePlan').onclick=async()=>{
 const plan=$('savedPlans').value,review=$('reviewProjects').value;
 if(!plan||!review){const field=plan?$('reviewProjects'):$('savedPlans');field.focus();field.setCustomValidity(plan?'Choose a photo review.':'Choose a saved plan.');field.reportValidity();field.setCustomValidity('');return;}
 try{
  const data=await api('/api/rwhs/plans/'+plan+'/compare/'+review);
  const box=$('comparison');box.replaceChildren(el('p','Matches use structure and activity labels. Check the cycle and original records before drawing conclusions.'));
  const link=el('a','Open photo review');link.href='/rwhs.html?review='+encodeURIComponent(review);box.append(link);
  const groups=new Map();
  for(const row of data.rows){if(!groups.has(row.structure))groups.set(row.structure,[]);groups.get(row.structure).push(row);}
  for(const [structure,rows] of groups){
   const details=el('details');details.append(el('summary',structure));
   details.append(table(['Activity','Planned start','Planned end','Matching photo records'],rows.map(r=>[
    r.stage.replaceAll('_',' '),r.start.replace('T',' '),r.end.replace('T',' '),
    r.photos.length?r.photos.map(p=>p.file+' · cycle '+(p.cycle||'unknown')+' · '+(p.recordedStart?'start '+p.recordedStart:p.photoTime?'photo '+p.photoTime:'time unknown')+(p.confirmed?'':' · unconfirmed')).join(' | '):'No matching labelled photo'
   ])));box.append(details);
  }
  status('Comparison ready.');
 }catch(error){status(error.message);}
};
$('downloadPlan').onclick=()=>{
 if(!current)return;
 const quote=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 const lines=[['planned_start','planned_end','structure','team','activity','minutes','straight_line_km'],...current.result.events.map(e=>[e.start,e.end,e.structure,e.crew,e.stage,e.minutes,e.distanceKm??''])];
 const blob=new Blob(['\ufeff'+lines.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='rwhs-planned-sequence.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
enter();
