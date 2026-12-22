const $=s=>document.querySelector(s);
let key='',records=[],urls=[];
const msg=s=>$('#message').textContent=s;
async function api(path,options={}){
 const headers=new Headers(options.headers);headers.set('Authorization','Bearer '+key);
 const r=await fetch(path,{...options,headers});if(!r.ok){
  const body=await r.json().catch(()=>null);
  throw Error(r.status===401?'Gallery access key invalid.':r.status===403?'Upload key invalid.':body?.error||`Request failed (HTTP ${r.status}).`);
 }return r;
}
function draw(){
 for(const u of urls)URL.revokeObjectURL(u);urls=[];
 const list=$('#photos');list.replaceChildren();
 const rows=records.filter(r=>['block','site','activity'].every(k=>!$('#'+k).value||r[k]===$('#'+k).value));
 for(const row of rows){
  const a=document.createElement('article'),img=document.createElement('img'),info=document.createElement('div');
  img.alt='Edited Work';info.textContent=[row.block,row.site,row.activity,row.record_id?'Record '+row.record_id:'Record not identified',row.filename].join(' · ');a.append(img,info);list.append(a);
  api('/api/photos/'+row.id).then(r=>r.blob()).then(blob=>{const u=URL.createObjectURL(blob);urls.push(u);img.src=u}).catch(()=>{img.alt='Preview unavailable'});
 }
}
async function load(){
 records=await(await api('/api/photos')).json();
 for(const k of ['block','site','activity']){
  const el=$('#'+k),old=el.value;el.replaceChildren(new Option('All',''));
  for(const v of [...new Set(records.map(r=>r[k]))].sort())el.add(new Option(v,v));
  el.value=old;
 }
 draw();msg(records.length?records.length+' edited photos':'No edited photos have been uploaded yet. Use Upload edited copy to add one.');
}
$('#unlock').onsubmit=async e=>{e.preventDefault();key=$('#key').value;try{await load();$('#content').hidden=false;$('#unlock').hidden=true;$('#key').value=''}catch(err){key='';msg(err.message)}};
$('#upload').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=e.submitter;button.disabled=true;try{await api('/api/photos',{method:'POST',headers:{'x-upload-key':$('#uploadKey').value},body:new FormData(form)});form.reset();await load()}catch(err){msg(err.message)}finally{button.disabled=false}};
for(const k of ['block','site','activity'])$('#'+k).onchange=draw;

$('#download').onclick=async()=>{
 const q=new URLSearchParams();for(const k of ['block','site','activity'])if($('#'+k).value)q.set(k,$('#'+k).value);
 try{const r=await api('/api/archive?'+q);const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download='Edited-Work.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)}catch(err){msg(err.message)}
};
$('#missing').onclick=async()=>{
 try{const data=await(await api('/api/missing')).json(),box=$('#missingList');box.hidden=false;box.replaceChildren();
 const title=document.createElement('h2');title.textContent='Records without a mapped upload ('+data.length+')';box.append(title);
 for(const r of data){const p=document.createElement('p');p.textContent=[r.id,r.block,r.site,r.activity].join(' · ');box.append(p)}
 }catch(err){msg(err.message)}
};
