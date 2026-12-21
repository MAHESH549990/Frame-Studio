const $=id=>document.getElementById(id);
const node=(tag,value,cls)=>{
 const n=document.createElement(tag);
 if(value!==undefined)n.textContent=value;
 if(cls)n.className=cls;
 return n;
};
const base='/api/site-audit';
let data,pairs=[],page=0,selected,other,timer,requestId=0;
let preferred=new URLSearchParams(location.search).get('run');
const perPage=6;
const warn=e=>$('message').textContent=e?.message||'';
async function api(path,body){
 const options=body?{method:'POST',body}:{};
 if(body&&!(body instanceof FormData)){
  options.headers={'Content-Type':'application/json'};
  options.body=JSON.stringify(body);
 }
 const response=await fetch(path,options);
 const result=await response.json().catch(()=>({error:'Could not load the report.'}));
 if(!response.ok)throw Error(result.error);
 return result;
}
async function refresh(){
 clearTimeout(timer);
 try{
  const {progress:p,runs,labels={},queued}=await api(base);
  const legacy=queued===undefined;
  $('note').querySelector('button').disabled=legacy;
  $('note').querySelector('button').textContent=legacy?'Restart Frame Studio to save decisions':'Save review note';
  if(legacy)warn(new Error('Restart Frame Studio to enable new ZIP and PDF checks. Saved reports are still available.'));
  $('workspace').hidden=false;
  const active=p&&!['Complete','Failed'].includes(p.state);
  const portalRun=runs.find(run=>labels[run]==='Portal');
  $('portalOverview').hidden=!portalRun;
  $('portalOverview').onclick=async()=>{
   $('runs').value=portalRun;
   try{await load();$('report').scrollIntoView();}catch(e){warn(e);}
  };
  $('sync').disabled=!!active||!!queued;
  $('compareSource').disabled=legacy||!!active||!!queued;
  $('progress').hidden=!active&&p?.state!=='Failed';
  if(active||queued){
   $('progress').hidden=false;
   $('progress').replaceChildren(node('strong',[p.state,p.block,p.site].filter(Boolean).join(' · ')));
   if(p.total){
    const meter=node('progress');meter.max=p.total;meter.value=p.done;
    $('progress').append(meter,node('span',p.done+' / '+p.total+' · '+p.photos+' photos'));
   }
   timer=setTimeout(refresh,3500);
  }else if(p?.state==='Failed')$('progress').textContent='Scan failed. '+p.message;
  if(runs.length&&$('runs').options[0]?.value!==runs[0]){
   $('runs').replaceChildren(...runs.map(run=>new Option((labels[run]||'Report')+' · '+run.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/,'$3/$2/$1 · $4:$5:$6'),run)));
   if(preferred&&runs.includes(preferred))$('runs').value=preferred;
   preferred=null;
   const autoOpen=$('runs').options.length&&new URLSearchParams(location.search).has('run');
   await load();
   if(autoOpen)$('report').scrollIntoView();
  }
  if(!runs.length&&!active)$('connect').open=true;
 }catch(e){warn(e);}
}
async function load(){
 const token=++requestId,run=$('runs').value;
 const report=await api(base+'/'+run);
 if(token!==requestId)return;
 data=report;
 $('report').hidden=false;
 $('csv').href=base+'/'+run+'/csv';
 const s=data.stats;
 $('kind').value=data.incoming?'':'Exact';
 $('scope').value='priority';
 $('search').value='';
 $('sourceInfo').textContent=data.incoming?data.label+' · Compared with '+(Object.entries(data.sources).map(([k,v])=>v+' '+k+' records').join(', ')||'no earlier records')+'. Same-site history is separate. Unknown locations and PDF matches need review.':'Portal comparison · Only records from different sites are shown.';
 history.replaceState(null,'','?run='+run);
 $('totals').replaceChildren();
 const metrics=data.incoming?[[data.incoming,'Incoming photos'],[s.ExactWithinPairs+s.ExactCrossBlockPairs,'Exact cross-site pairs'],[s.SimilarWithinPairs+s.SimilarCrossBlockPairs,'Visual cross-site pairs'],[s.ExactPdfPairs+s.SimilarPdfPairs,'PDF pairs']]:[[s.photos,'Photo records'],[s.sites+' / '+s.listed,'Sites with photos'],[s.ExactGroups,'Identical file groups'],[s.SimilarGroups,'Visual candidates']];
 for(const [value,caption] of metrics){
  const tile=node('div');tile.append(node('b',value),caption);$('totals').append(tile);
 }
 const coverage=$('coverageText');
 coverage.replaceChildren(node('p',Object.entries(data.sites).map(([name,sites])=>name+' · '+sites.length+' listed').join('   /   ')),
  node('p',s.ExactPairs+' exact record pairs, including '+s.ExactCrossBlockPairs+' across blocks. One file can appear in several pairs.'),
  node('p','Identical files have matching SHA-256 digests. Visual candidates need human review. A match alone does not establish whether work took place. Times come from filenames.'),
  node('p',data.skipped+' unsupported entries skipped · '+data.unreadable.length+' files unavailable for visual comparison.'));
 const missing=data.coverage?.filter(r=>r.listed!==r.loaded)||[];
 if(data.coverage){
  const total=data.coverage.reduce((n,r)=>n+(r.listed||0),0);
  coverage.append(node('p',total+' records in site summaries · '+s.photos+' exported photos · '+missing.length+' sites with a count difference.'));
  for(const e of missing)coverage.append(node('div',e.block+' · '+e.site+' — '+e.loaded+' scanned / '+(e.listed??'unknown')+' listed'));
 }
 for(const e of data.errors){
  const empty=data.coverage?.some(r=>r.block===e.block&&r.site===e.site&&r.listed===0);
  coverage.append(node('p',[e.block,e.site,empty?'No photos in site summary':e.reason].join(' · ')));
 }
 const issues=[];
 if(data.pages)coverage.append(node('p',data.pages+' PDF pages. Pages without supported embedded photos: '+(data.pagesWithoutPhotos.join(', ')||'none')));
 if(data.pagesWithoutPhotos?.length)issues.push(data.pagesWithoutPhotos.length+' pages without photos');
 if(data.incoming)coverage.append(node('p',(s.ExactSamePairs+s.SimilarSamePairs)+' same-site pairs · '+(s.ExactUnknownPairs+s.SimilarUnknownPairs)+' pairs without complete location details. Choose Location to see these separately.'));
 if(missing.length)issues.push(missing.length+' site count mismatches');
 if(data.errors.length)issues.push(data.errors.length+' site notices');
 if(data.unreadable.length)issues.push(data.unreadable.length+' unreadable files');
 if(data.skipped)issues.push(data.skipped+' skipped entries');
 $('coverage').querySelector('summary').textContent=['Coverage and limitations',...issues].join(' · ');
 $('coverage').classList.toggle('hasIssues',!!issues.length);
 $('coverage').open=false;
 $('block').replaceChildren(new Option('All blocks',''),...Object.keys(data.sites).map(b=>new Option(b,b)));
 filter();
}
function category(a,b){
 if([a,b].some(r=>r.sourceType==='PDF'))return 'pdf';
 const norm=v=>String(v||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
 if(![a.site,a.block,b.site,b.block].every(norm))return 'unknown';
 if(norm(a.block)!==norm(b.block))return 'across';
 return norm(a.site)===norm(b.site)?'same':'within';
}
function filter(){
 if(!data)return;
 const kind=$('kind').value,scope=$('scope').value,block=$('block').value,search=$('search').value.trim().toLowerCase();
 pairs=[];
 for(const group of data.groups){
  if(kind&&kind!==group.kind)continue;
  for(const [i,j] of group.pairs){
   const a=data.records[i],b=data.records[j];
   const relation=category(a,b);
   if(scope==='priority'?relation==='same':scope==='sites'?!['within','across'].includes(relation):scope&&relation!==scope)continue;
   if(block&&a.block!==block&&b.block!==block)continue;
   if(search&&![a,b].some(r=>[r.block,r.site,r.activity,r.file,r.structure,r.sha,r.source].join(' ').toLowerCase().includes(search)))continue;
   pairs.push({group,i,j});
  }
 }
 const priority={across:0,within:0,pdf:1,unknown:2,same:3};
 pairs.sort((a,b)=>priority[category(data.records[a.i],data.records[a.j])]-priority[category(data.records[b.i],data.records[b.j])]);
 page=0;render();
}
function record(index,partner){
 const r=data.records[index],card=node('div'),link=node('a'),image=node('img');
 link.href=base+'/'+data.run+'/photo/'+index;link.target='_blank';link.rel='noopener';
 image.src=link.href+'?preview=1';image.alt='Open original · '+r.site;image.loading='lazy';
 link.append(image,'View full photo ↗');
 const button=node('button','Review pair');
 button.onclick=()=>{selected=index;other=partner;$('note').reset();$('notice').textContent='';historyForRecord();$('review').showModal();};
 if(r.source)card.append(node('small',r.source,'sourceName'));
 card.append(link,node('span',r.page?'PDF · Page '+r.page:r.block||'Block unknown'),node('h3',r.site||'Site unverified'),
  node('span',[r.activity,r.structure].filter(Boolean).join(' · ')));
 if(r.filenameTime)card.append(node('small','Filename time · '+r.filenameTime));
 card.append(node('small',r.file),button);
 if(/^[a-f0-9]{64}$/.test(r.sha||'')){
  const correction=node('button','Create labelled correction');correction.dataset.correctionSha=r.sha;card.append(correction);
 }
 return card;
}
function render(){
 const start=page*perPage;
 $('count').textContent=pairs.length? (start+1)+'–'+Math.min(start+perPage,pairs.length)+' of '+pairs.length+' pairs · '+new Set(pairs.map(p=>p.group.id)).size+' groups':'No matching pairs in this selection';
 if(!pairs.length&&data.incoming&&$('scope').value==='priority'&&(data.stats.ExactSamePairs||data.stats.SimilarSamePairs))$('count').textContent+=' · Check Same-site history under Location.';
 $('prev').disabled=page===0;$('next').disabled=start+perPage>=pairs.length;
 $('matches').replaceChildren();
 for(const {i,j,group:g} of pairs.slice(start,start+perPage)){
  const card=node('article'),head=node('div',undefined,'heading'),body=node('div',undefined,'pair');
  head.append(node('strong','Group '+g.id+' · '+({across:'Different blocks',within:'Same block · different sites',same:'Same-site history',unknown:'Check location',pdf:'PDF comparison'})[category(data.records[i],data.records[j])]),
   node('span',g.kind==='Exact'?'Identical file · SHA-256':'Visual candidate · '+g.method,g.kind==='Exact'?'tag':'tag candidate'));
  const decision=data.notes.findLast(n=>n.decision&&((n.index===i&&n.other===j)||(n.index===j&&n.other===i)));
  if(decision)head.append(node('strong',decision.decision+' · '+decision.user));
  body.append(record(i,j),record(j,i));card.append(head,body);$('matches').append(card);
 }
}
function historyForRecord(){
 const r=data.records[selected];$('target').textContent=[r.block,r.site,r.activity,r.name].join(' · ')+' ↔ '+data.records[other].name;
 $('history').replaceChildren();
 for(const n of data.notes.filter(n=>(n.index===selected&&(!n.decision||n.other===other))||(n.index===other&&n.other===selected))){
  const p=node('p',(n.decision?n.decision+' · ':'')+n.user+' · '+new Date(n.date).toLocaleString()+' — '+n.note);
  if(n.attachment){
   const a=node('a','View supporting photo');a.href=base+'/'+data.run+'/evidence/'+n.attachment;a.target='_blank';a.rel='noopener';p.append(node('br'),a);
  }
  $('history').append(p);
 }
}
$('note').onsubmit=async e=>{
 e.preventDefault();const form=new FormData(e.target);form.set('index',selected);form.set('other',other);
 if(!form.get('photo').size)form.delete('photo');
 try{
  const entry=await api(base+'/'+data.run+'/notes',form);
  data.notes.push(entry);historyForRecord();render();$('note').reset();$('notice').textContent='Review saved.';
 }catch(error){$('notice').textContent=error.message;}
};
for(const key of ['scope','kind','block','search'])$(key).oninput=filter;
$('runs').onchange=()=>load().catch(warn);
for(const key of ['prev','next'])$(key).onclick=()=>{page+=key==='prev'?-1:1;render();$('count').scrollIntoView();};
$('archive').onsubmit=async e=>{
 e.preventDefault();warn();$('compareSource').disabled=true;
 try{
  const form=new FormData(e.target);
  if(form.get('source').size>100*1024*1024)throw Error('Use a file up to 100 MB.');
  await api(base+'/compare',form);
  e.target.reset();preferred=null;await refresh();
 }catch(error){warn(error);$('compareSource').disabled=false;}
};
$('portal').onsubmit=async e=>{
 e.preventDefault();warn();const body=Object.fromEntries(new FormData(e.target));e.target.reset();
 try{
  await api(base+'/sync',body);
  {$('sync').disabled=true;$('connect').open=false;timer=setTimeout(refresh,2000);}
 }catch(error){warn(error);}
};


refresh().catch(warn);
