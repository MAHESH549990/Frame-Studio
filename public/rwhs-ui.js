const $=id=>document.getElementById(id);
const stages=['pre','desilting','cleaning','remove_sand','remove_geotextile','remove_grit','remove_boulders','fill_boulders','fill_grit','fill_geotextile','fill_sand','recharge_test','post','other'];
const PAGE_SIZE=25;
let current=null,page=0,loadVersion=0;
const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const readable=s=>s==='cleaning'?'Shaft cleaning':s==='recharge_test'?'Recharge test':(s||'').replaceAll('_',' ');
const siteKey=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function mappingFor(location){
 return current?.siteMappings?.find(m=>siteKey(m.site)===siteKey(location));
}
function applyMappedBlock(row){
 const match=mappingFor(row.form.location);if(!match)return false;
 row.form.block=match.block;row.form.blockSource='Site mapping: '+match.source;
 row.form.applyMapping=true;row.form.confirmed=false;return true;
}
function status(message){$('status').textContent=message;}
async function api(url,options={}){
 const response=await fetch(url,options);
 let data;try{data=await response.json();}catch{throw Error('The server could not complete the request.');}
 if(!response.ok)throw Error(data.error||'Request failed.');
 return data;
}
const post=(url,data={})=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
async function list(){
 const projects=await api('/api/rwhs/projects');
 $('projects').replaceChildren(new Option('Select a review',''));
 for(const p of projects)$('projects').add(new Option(p.name+' · '+new Date(p.created).toLocaleDateString(),p.id));
}
async function enter(){
 try{
  api('/api/site-audit/workbook/status').then(r=>{$('bookAction').hidden=!r.ready;}).catch(()=>{});
  $('reviewPicker').hidden=$('workspace').hidden=false;$('upload').hidden=false;
  await list();
  const requested=new URLSearchParams(location.search).get('review');
  if(requested&&[...$('projects').options].some(option=>option.value===requested)){
   $('projects').value=requested;load(requested);
  }
 }catch(error){status(error.message);}
}
function progress(job){
 const box=$('jobStatus');box.hidden=!job;box.replaceChildren();
 if(!job)return;
 const meter=el('progress');meter.max=job.total||1;meter.value=job.done||0;
 box.append(el('strong',job.state==='processing'?'Processing ZIP':job.state==='complete'?'Processing complete':'Processing '+job.state),meter,
  el('span',job.done+' of '+job.total+' photos'+(job.message?' · '+job.message:'')));
 if(['failed','interrupted'].includes(job.state)){
  const retry=el('button','Retry processing');retry.onclick=async()=>{
   try{await post('/api/rwhs/projects/'+$('projects').value+'/retry');await load($('projects').value);}
   catch(error){status(error.message);}
  };box.append(retry);
 }
}
let archiveTimer;
async function showArchive(id,recheck=false){
 clearTimeout(archiveTimer);
 const url='/api/site-audit/reviews/'+id;
 try{
  if(recheck)await post(url);
  const r=await api(url);
  if(String(current?.id)!==String(id))return;
  $('archiveStatus').hidden=false;
  $('openMatches').hidden=r.state!=='Complete';
  $('recheckArchive').disabled=r.state==='Queued';
  if(r.state==='Queued'){
   $('archiveMessage').textContent='Comparing with earlier ZIP reviews, portal photos and PDFs…';
   archiveTimer=setTimeout(()=>showArchive(id),2500);
  }else if(r.state==='Complete'){
   $('openMatches').href='/site-audit.html?run='+r.run;
   $('archiveMessage').textContent=(r.ExactWithinPairs+r.ExactCrossBlockPairs)+' exact cross-site pairs · '+(r.SimilarWithinPairs+r.SimilarCrossBlockPairs)+' visual cross-site pairs · '+(r.ExactPdfPairs+r.SimilarPdfPairs)+' PDF pairs · '+(r.ExactUnknownPairs+r.SimilarUnknownPairs)+' unverified locations. Same-site history is separate.';
   $('recheckArchive').textContent='Check again';
  }else $('archiveMessage').textContent=r.message||'Check this review against previous ZIPs, PDFs and portal scans.';
 }catch(error){if(recheck)status(error.message);}
}
$('recheckArchive').onclick=()=>current&&showArchive(current.id,true);
async function load(id){
 clearTimeout(archiveTimer);$('archiveStatus').hidden=true;
 const version=++loadVersion;
 current=null;page=0;$('review').hidden=true;$('results').replaceChildren();$('jobStatus').hidden=true;
 if(!id)return;
 try{
  while(version===loadVersion){
   const project=await api('/api/rwhs/projects/'+id);
   if(version!==loadVersion)return;
   progress(project.job);
   if(project.job?.state==='processing'){
    status('Reading photo stamps in the background. You can leave this review and return later.');
    await new Promise(resolve=>setTimeout(resolve,2500));continue;
   }
   if(project.job&&project.job.state!=='complete'){status('Processing needs attention.');return;}
   current=project;
   for(const row of current.rows){
    row.form={workers:row.workers||'',team:row.team||'',structure:row.structure||row.stamp?.structure||'',cycle:row.cycle||row.stamp?.cycle||'',
     location:row.location||row.stamp?.location||'',time:row.time||row.stamp?.start||'',endtime:row.endtime||row.stamp?.end||'',
     observed:row.observed||row.stamp?.stamp||row.captured||'',stage:row.stage||row.stamp?.stage||row.filenameStage||row.suggestion||'',confirmed:!!row.confirmed,
     block:row.block||row.stamp?.block||'',blockSource:row.blockSource|| (row.stamp?.block?'Photo text':''),applyMapping:false};
   }
   $('mappingImport').hidden=false;
   const maps=project.siteMappings||[];
   $('mappingInfo').textContent=maps.length?maps.length+' mapped sites · '+maps[0].source:'No site mapping saved for this review.';
   $('reviewTitle').textContent=project.name+' · Photo review';
   $('exportReview').href='/api/rwhs/projects/'+id+'/export';
   for(const button of ['save','train'])$(button).hidden=false;
   $('review').hidden=false;renderPage();showArchive(id);window.previewSchedule?.(true);status('Review extracted fields. Recheck the sequence after corrections.');
   $('results').replaceChildren();
   const checks=await api('/api/rwhs/projects/'+id+'/check');
   if(version===loadVersion&&current?.id===project.id)showResults(checks);
   return;
  }
 }catch(error){if(version===loadVersion)status(error.message);}
}
$('upload').onsubmit=async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;
 try{
  const form=new FormData(event.target);
  if(form.get('start')>form.get('end')||form.get('end')>form.get('postEnd'))throw Error('Dates must be in order.');
  status('Uploading ZIP…');
  const project=await api('/api/rwhs/projects',{method:'POST',body:form});
  await list();$('projects').value=project.id;load(project.id);
 }catch(error){status(error.message);}finally{button.disabled=false;}
};
$('projects').onchange=()=>load($('projects').value);
function orderedIndices(){
 const indices=current.rows.map((_,index)=>index),mode=$('photoOrder').value;
 const time=index=>current.rows[index].form.time||current.rows[index].form.observed||'';
 const structure=index=>current.rows[index].form.structure||'';
 if(mode!=='zip')indices.sort((a,b)=>{
  if(mode==='structure'){const x=structure(a)||'\uffff',y=structure(b)||'\uffff';if(x!==y)return x.localeCompare(y);}
  return (time(a)||'\uffff').localeCompare(time(b)||'\uffff')||a-b;
 });
 return indices;
}
$('photoOrder').onchange=()=>{page=0;renderPage();};
function renderPage(){
 const photos=$('photos');photos.replaceChildren();
 if(!current)return;
 const pages=Math.max(1,Math.ceil(current.rows.length/PAGE_SIZE));
 page=Math.max(0,Math.min(page,pages-1));
 $('pageInfo').textContent='Photos '+(page*PAGE_SIZE+1)+'–'+Math.min((page+1)*PAGE_SIZE,current.rows.length)+' of '+current.rows.length;
 $('prevPage').disabled=page===0;$('nextPage').disabled=page===pages-1;
 const order=orderedIndices();
 for(let position=page*PAGE_SIZE;position<Math.min((page+1)*PAGE_SIZE,current.rows.length);position++){
  const index=order[position];
  const row=current.rows[index],card=el('article');card.className='photo';card.id='photo-'+index;
  const image=el('img');image.src='data:image/webp;base64,'+row.thumb;image.alt=row.file;image.loading='lazy';card.append(image);
  const body=el('div');body.append(el('h3',row.file));
  if(row.duplicate)body.append(el('small','File-level hint only · '+row.duplicateType+' candidate. See Previous photo matches for site verification.'));
  if(row.stamp?.text){const details=el('details');details.append(el('summary','Text read from photo'),el('pre',row.stamp.text));body.append(details);}
  const grid=el('div');grid.className='grid';
  const blockBox=el('div');
  function drawBlock(){
   const match=mappingFor(row.form.location);
   blockBox.replaceChildren(el('p','Block: '+(row.form.block||'Unknown')+(row.form.blockSource?' · '+row.form.blockSource:'')));
   if(match&&siteKey(match.block)!==siteKey(row.form.block)){
    blockBox.append(el('p',(row.form.block?'Mapping differs: ':'Mapped block: ')+match.block+' · '+match.source));
    {
     const use=el('button','Use mapped block');use.type='button';use.className='smallButton';
     use.onclick=()=>{applyMappedBlock(row);confirmed.checked=false;drawBlock();};blockBox.append(use);
    }
   }else if(!match)blockBox.append(el('small','No exact site match in the saved mapping.'));
  }
  function field(label,key,type='text'){
   const wrap=el('label',label),input=el('input');input.type=type;
   if(type==='datetime-local')input.step='1';else input.maxLength=100;
   input.value=row.form[key];input.disabled=false;
   input.oninput=()=>{
    row.form[key]=input.value;row.form.confirmed=false;confirmed.checked=false;
    if(key==='location'){
     if(row.form.applyMapping){row.form.block=row.block||row.stamp?.block||'';row.form.blockSource=row.blockSource||'';row.form.applyMapping=false;}
     drawBlock();
    }
   };wrap.append(input);grid.append(wrap);
  }
  field('Location or site','location');field('Structure ID','structure');field('Service cycle','cycle');field('Recorded team ID (optional)','team');field('Worker IDs from register (comma separated)','workers');
  field('Photo date and time','observed','datetime-local');field('Activity start','time','datetime-local');field('Activity end','endtime','datetime-local');
  const label=el('label','Activity'),select=el('select');select.add(new Option('Choose activity',''));
  for(const stage of stages)select.add(new Option(readable(stage),stage));
  select.value=row.form.stage;select.disabled=false;select.onchange=()=>{row.form.stage=select.value;row.form.confirmed=false;confirmed.checked=false;};
  label.append(select);grid.append(label);body.append(grid);
  const confirmLabel=el('label','Confirm fields against the photo and site records');
  const confirmed=el('input');confirmed.type='checkbox';confirmed.checked=row.form.confirmed;confirmed.disabled=false;
  confirmed.onchange=()=>{row.form.confirmed=confirmed.checked;};confirmLabel.prepend(confirmed);body.append(confirmLabel);
  drawBlock();body.append(blockBox);
  {
   const rescan=el('button','Read full photo');rescan.className='smallButton';rescan.onclick=async()=>{
    rescan.disabled=true;rescan.textContent='Reading full photo…';
    try{
     const {stamp}=await post('/api/rwhs/projects/'+current.id+'/photos/'+index+'/rescan');
     row.stamp=stamp;
     for(const [key,value] of Object.entries({structure:stamp.structure,cycle:stamp.cycle,location:stamp.location,time:stamp.start,endtime:stamp.end,observed:stamp.stamp,stage:stamp.stage})){
      if(!row.form[key]&&value)row.form[key]=value;
     }
     row.form.confirmed=false;renderPage();status('Full photo read. Review any newly filled fields.');
    }catch(error){status(error.message);rescan.disabled=false;rescan.textContent='Read full photo';}
   };body.append(rescan);
  }
  if(!row.structure||!row.time||!row.stage)body.append(el('small','Extracted values and suggestions need review. Leave unknown fields blank.'));
  card.append(body);photos.append(card);
 }
}
$('prevPage').onclick=()=>{page--;renderPage();$('photoNav').scrollIntoView({block:'start'});};
$('nextPage').onclick=()=>{page++;renderPage();$('photoNav').scrollIntoView({block:'start'});};
async function save(){
 if(!current)return;
 await post('/api/rwhs/projects/'+current.id+'/review',{rows:current.rows.map(r=>r.form)});
 for(const row of current.rows)if(row.form.applyMapping){
  row.block=row.form.block;row.blockSource=row.form.blockSource;row.form.applyMapping=false;
 }
 status('Labels saved.');
}
$('importMapping').onclick=async()=>{
 if(!current)return;
 try{
  const file=$('mappingFile').files[0],source=$('mappingSource').value.trim();
  if(!file||!source)throw Error('Choose the site register CSV and enter its source reference.');
  if(file.size>180000)throw Error('The CSV must be under 180 KB.');
  const csv=await file.text(),id=current.id;
  await save();
  const result=await post('/api/rwhs/projects/'+id+'/site-map',{csv,source});
  await load(id);status('Saved mapping for '+result.count+' sites. Apply matching blocks, then save labels.');
 }catch(error){status(error.message);}
};
$('applyMapping').onclick=()=>{
 if(!current)return;
 let count=0;
 for(const row of current.rows)if(!row.form.block&&applyMappedBlock(row))count++;
 renderPage();status(count+' missing block labels filled from the mapping. Save labels to record them.');
};
$('exportReview').onclick=async e=>{
 e.preventDefault();
 if(!current)return;
 const id=current.id;
 try{
  await save();
  const res=await fetch('/api/rwhs/projects/'+id+'/export');
  if(!res.ok)throw Error((await res.json()).error);
  const link=el('a');link.href=URL.createObjectURL(await res.blob());link.download='rwhs-review-'+id+'.zip';link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  status('Extract the ZIP and open Open review.html to see the sequence and issues.');
 }catch(err){status(err.message)}
};
$('save').onclick=()=>save().catch(error=>status(error.message));
function showPhoto(index){
 page=Math.floor(orderedIndices().indexOf(index)/PAGE_SIZE);renderPage();
 $('photo-'+index)?.scrollIntoView({behavior:'smooth',block:'center'});
}
function table(headers,rows){
 const wrap=el('div');wrap.className='tableWrap';const t=el('table'),head=el('thead'),tr=el('tr');
 for(const title of headers)tr.append(el('th',title));head.append(tr);t.append(head);
 const body=el('tbody');for(const values of rows){
  const row=el('tr');for(const value of values){const cell=el('td');if(value instanceof Node)cell.append(value);else cell.textContent=String(value??'');row.append(cell);}body.append(row);
 }t.append(body);wrap.append(t);return wrap;
}
function actionFor(issue){
 if(issue.message.includes('pre-service and post-service share the date'))return 'Check the original records for this structure and cycle. Pre and post must have different dates.';
 if(issue.message.startsWith('Missing '))return 'Fill the missing fields from the original photo or site records.';
 if(issue.message.includes('not been confirmed'))return 'Review the fields and tick the confirmation box.';
 if(issue.message.includes('No labelled evidence'))return 'Review missing stages for this structure and cycle.';
 if(issue.type==='conflict')return 'Compare the original records and correct any reading errors.';
 if(issue.message.includes('duration'))return 'Check the recorded start and end.';
 if(issue.message.includes('Photo time'))return 'Confirm the activity start from site records.';
 return 'Review the original photo and supporting records.';
}
function showResults(result){
 const box=$('results');box.replaceChildren();
 const banner=el('div','Sequence result · '+result.status);banner.className='resultBanner';box.append(banner);
 const issues=result.issues||[];
 box.append(el('p',result.workerRecords?result.workerRecords+' confirmed worker entries checked against saved reviews.':'Worker overlap not checked. Enter worker IDs from the attendance register and confirm start and end times.'));

 box.append(el('h3','Issues ('+issues.length+')'));
 if(!issues.length)box.append(el('p','No issues found in the supplied records.'));
 else{
  const filter=el('select');for(const value of ['all','conflict','review'])filter.add(new Option(readable(value),value));
  const label=el('label','Show issues');label.append(filter);box.append(label);
  const area=el('div');box.append(area);
  const draw=()=>{
   const filtered=issues.filter(i=>filter.value==='all'||i.type===filter.value);
   const rows=filtered.map(issue=>{
    const index=current.rows.findIndex(r=>r.file===issue.file);
    const file=el('span',issue.file);
    if(index>=0){const button=el('button','Review photo');button.className='smallButton';button.onclick=()=>showPhoto(index);file.append(el('br'),button);}
   if(issue.otherFile)file.append(el('br'),el('small',issue.otherFile));
   return [issue.type,file,issue.block||'—',issue.structure||'—',readable(issue.stage)||'—',issue.time?.replace('T',' ')||'—',issue.message,actionFor(issue)];
   });
   area.replaceChildren(table(['Status','Photo or structure','Block','Structure ID','Activity','Recorded time','What happened','What to do'],rows));
  };
  filter.onchange=draw;draw();
 }
 box.append(el('h3','Daily structure counts'),el('p','Provisional limits. Each structure counts once per activity category per day.'));
 box.append(table(['Date','Activity','Structures','Proposed range','Result'],(result.daily||[]).map(d=>[d.day,readable(d.category),d.count,d.min+'–'+d.max,d.assessment])));
}
$('check').onclick=async()=>{
 if(!current)return;
 try{await save();const result=await api('/api/rwhs/projects/'+current.id+'/check');showResults(result);$('results').scrollIntoView({block:'start'});status('Sequence check complete.');}
 catch(error){status(error.message);}
};
$('train').onclick=async()=>{
 if(!current)return;
 try{await save();const result=await post('/api/rwhs/projects/'+current.id+'/train');status('Added '+result.count+' labelled examples to the classifier.');}
 catch(error){status(error.message);}
};
enter();
