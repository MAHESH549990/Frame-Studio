const icons={
 more:'<path stroke-width="4" d="M5 12h.01M12 12h.01M19 12h.01"/>',
 expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
 photo:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m5 19 5-5 3 2 4-5 4 5"/>',
 edit:'<path d="m4 20 4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z"/><path d="m13 6 5 5"/>',
 layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
 history:'<path d="M3 12a9 9 0 1 0 3-6.7L3 9m0-6v6h6m3-3v6l4 2"/>',
 spark:'<path d="m12 2 2.3 7.7L22 12l-7.7 2.3L12 22l-2.3-7.7L2 12l7.7-2.3L12 2Z"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v1"/>',
 shield:'<path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
 download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
 close:'<path d="m6 6 12 12M18 6 6 18"/>'
};
function icon(name){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';}
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const $=id=>document.getElementById(id);
const mobile=matchMedia('(max-width: 800px)');
function setDetectionLayout() { $('detected').open=!mobile.matches; }
mobile.addEventListener('change',setDetectionLayout);
setDetectionLayout();
const zoom=$('zoom');
$('expand').onclick=()=>{zoom.querySelector('img').src=$('previewImage').src;zoom.showModal()};
zoom.onclick=e=>{if(e.target===zoom||e.target.closest('button'))zoom.close()};
zoom.onclose=()=>zoom.querySelector('img').removeAttribute('src');
$('chooseImage').onclick=()=>openDrawer('library');
let images=[],selected=null,showOriginal=false,drawerMode='';
async function api(url,options={}){
 const r=await fetch(url,options);
 let data;try{data=await r.json();}catch{throw new Error('Unexpected server response.');}
 if(!r.ok)throw new Error(data.error||'Request failed.');
 return data;
}
const post=(url,data={})=>api(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function notice(message,error=false){$('notice').textContent=message;$('notice').className='notice'+(error?' error':'');$('notice').hidden=false;}
const date=s=>new Date(s).toLocaleString();
async function refresh(){
 images=await api('/api/images');
 if(!images.some(i=>i.id===selected))selected=images[0]?.id??null;
 routePage();
}
function render(){

 const current=images.find(i=>i.id===selected);
 $('emptyCanvas').hidden=!!current;$('previewImage').hidden=!current;
 $('apply').disabled=$('objectPrompt').disabled=!current;
 $('dashboard').classList.toggle('empty',!current);
 $('expand').hidden=!current;
 if(!current){$('imageTitle').textContent='Image preview';$('download').hidden=true;return;}
 const id=showOriginal?current.root_id:current.id;
 $('previewImage').src='/api/images/'+id+'/content';
 detect(id);
 $('imageTitle').textContent=current.label;
 $('versionInfo').textContent=(showOriginal?'Original':'Version #'+current.id)+' · '+date(showOriginal?images.find(i=>i.id===current.root_id)?.created||current.created:current.created);
 $('download').hidden=false;$('download').href='/api/images/'+id+'/content';$('download').download=current.label.replace(/[^a-z0-9_-]/gi,'_')+'-'+id+'.png';
 $('currentTab').classList.toggle('selected',!showOriginal);$('originalTab').classList.toggle('selected',showOriginal);
}
$('refineColor').onclick=()=>$('colorPreview').close('refine');
$('saveColor').onclick=()=>$('colorPreview').close('save');
$('cancelColor').onclick=()=>$('colorPreview').close('cancel');
let activeScan=0;
$('rescan').onclick=()=>{
 const row=images.find(i=>i.id===selected);
 if(row)detect(showOriginal?row.root_id:row.id,true);
};
async function detect(id,deep=false){
 const serial=++activeScan,box=$('phrases');
 const summary=$('detected').querySelector('summary');
 summary.textContent=deep?'Detected text · Rescanning…':'Detected text · Reading…';
 $('rescan').hidden=false;
 $('rescan').disabled=true;
 $('scanStatus').textContent=deep?'Looking for small or faint text…':'';
 box.textContent='Reading text…';
 try{
  const endpoint='/api/images/'+id;
  const phrases=deep?await post(endpoint+'/rescan'):await api(endpoint+'/text');
  if(serial!==activeScan)return;
  $('rescan').hidden=deep;
  $('prompt').placeholder='Select a detected line or type the exact text';
  // Show only the lines returned by OCR, without inventing extra fields or
  // repeating a date extracted from an already displayed line.
  const seen=new Set();
  const visible=phrases.map(p=>p.trim()).filter(p=>{
   const key=p.toLocaleLowerCase().replace(/\s+/g,' ');
   if(!key||seen.has(key)||!/[\p{L}\p{N}]/u.test(p))return false;
   seen.add(key);return true;
  });
  summary.textContent='Detected text · '+visible.length;
  $('scanStatus').textContent=deep&&visible.length?'Scan complete. Check the text against the photo.':'';
  const fields=visible.map(text=>text.match(/^([^:：=]+?)\s*[:：=]\s+(.+)$/));
  const counts=new Map();
  for(const match of fields){
   if(!match)continue;
   const key=match[1].toLowerCase();
   counts.set(key,(counts.get(key)||0)+1);
  }
  function display(limit){
   box.replaceChildren();
   if(!visible.length){box.textContent='No clear text detected. Try a higher resolution image.';return;}
   for(const [index,phrase] of visible.slice(0,limit).entries()){
    const match=fields[index];
    const shortcut=match&&counts.get(match[1].toLowerCase())===1&&
      !/[:：=]\s/.test(match[2])&&!/\d{1,2}:\d{2}|\d{1,4}[-./]\d{1,2}[-./]\d{1,4}/.test(phrase)&&
      !/^(?:time|date|timestamp|capture time|capture date|समय|तारीख|दिनांक)$/i.test(match[1]);
    const pick=node('button',shortcut?match[1]+' · '+match[2]:phrase);
    pick.onclick=()=>{
     const field=$('prompt');
     const prefix=field.value.trimEnd();
     const next=shortcut?match[1]+' to ':'Change “'+phrase+'” to “”';
     const value=prefix?prefix+'\n'+next:next;
     if(value.length>field.maxLength){notice('Prompt is full. Apply the current changes first.',true);return;}
     field.value=value;
     const caret=value.length-(shortcut?0:1);
     field.focus();field.setSelectionRange(caret,caret);
    };
    box.append(pick);
   }
   if(visible.length>limit){
    const more=node('button','Show all detected text');
    more.onclick=()=>display(visible.length);box.append(more);
   }
  }
  display(6);
 }catch(err){if(serial===activeScan){summary.textContent='Detected text · Try again';(deep?$('scanStatus'):box).textContent=err.message;}}
 finally{if(serial===activeScan)$('rescan').disabled=false;}
}
$('currentTab').onclick=()=>{showOriginal=false;render();};
$('originalTab').onclick=()=>{showOriginal=true;render();};
$('editForm').onsubmit=async e=>{
 e.preventDefault();if(!selected)return;
 const manual=e.submitter===$('objectPrompt');
 const prompt=manual?'Recolor selected object':$('prompt').value.trim();if(!prompt)return;
 $('apply').disabled=$('objectPrompt').disabled=true;notice('Processing the selected image…');
 try{
  const source=images.find(i=>i.id===selected);
  const request={id:showOriginal?source.root_id:selected,prompt};
  let r=manual&&!$('prompt').value.trim()?{selectObject:true,hex:$('objectColor').value}:await post('/api/edit',{
    ...request,prompt:manual?$('prompt').value.trim():prompt,objectTool:manual
  });
  if(!r.hex&&r.selectObject)r.hex=$('objectColor').value;
  let selection=null;
  while(r.selectObject||r.token){
    if(r.selectObject){
      selection=await chooseObject(request.id,r.hex,selection,$('prompt').value.trim()||prompt);
      if(!selection){notice('No changes saved.');return;}
      const form=new FormData();
      request.prompt=manual?'Recolor selected object to '+selection.hex:prompt;
      for(const [key,value] of Object.entries({...request,...selection}))form.append(key,value);
      r=await api('/api/edit',{method:'POST',body:form});
    }
    $('refineColor').hidden=!selection;
    const dialog=$('colorPreview');
    $('colorDescription').textContent=r.from+' → '+r.to+' · Check edges before saving.';
    $('saveColor').disabled=true;
    $('colorImage').onload=()=>{$('saveColor').disabled=false};
    $('colorImage').onerror=()=>dialog.close('error');
    $('colorImage').src='/api/preview/'+r.token;
    const choice=await new Promise(resolve=>{dialog.onclose=()=>resolve(dialog.returnValue);dialog.returnValue='';dialog.showModal()});
    if(choice==='refine'&&selection){r={selectObject:true,hex:selection.hex};continue;}
    if(choice!=='save'){notice(choice==='error'?'Preview unavailable. Retry the edit.':'No changes saved.');return}
    r=await post('/api/edit',{...request,token:r.token});
  }
  selected=r.id;showOriginal=false;await refresh();
  if(mobile.matches)window.scrollTo(0,0);
  notice('Saved a new version. Changed “'+r.from+'” to “'+r.to+'”.');$('prompt').value='';
 }catch(err){notice(err.message,true);}finally{$('apply').disabled=$('objectPrompt').disabled=!selected;}
};
function closeDrawer(){$('overlay').close();$('overlay').hidden=true;drawerMode='';}
function node(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;}
function openDrawer(mode){
 studioNav.close();drawerMode=mode;$('overlay').hidden=false;$('drawerContent').replaceChildren();
 $('drawerTitle').textContent=mode==='library'?'Image library':'Version history';
 const body=$('drawerContent');$('overlay').showModal();body.parentElement.scrollTop=0;
 if(mode==='library'){
  const form=node('form');form.append(node('p','Add an original image to the workspace.','muted'));
  const file=node('input');file.type='file';file.setAttribute('aria-label','Choose image');file.accept='image/png,image/jpeg,image/webp';file.required=true;
  const btn=node('button','Store image','primary');const msg=node('div','','notice');msg.hidden=true;
  form.append(file,btn,msg);form.onsubmit=async e=>{
   e.preventDefault();btn.disabled=file.disabled=true;
   try{const fd=new FormData();fd.append('image',file.files[0]);const r=await api('/api/images',{method:'POST',body:fd});selected=r.id;showOriginal=false;
     await refresh();closeDrawer();window.scrollTo(0,0);}
   catch(err){msg.textContent=err.message;msg.hidden=false;}finally{file.disabled=btn.disabled=false;}
  };body.append(form,node('hr'));
 }
 const current=images.find(i=>i.id===selected);
 const list=mode==='history'?images.filter(i=>i.root_id===current?.root_id):[...new Map(images.slice().reverse().map(i=>[i.root_id,i])).values()].sort((a,b)=>b.id-a.id);
 if(!list.length)body.append(node('p','No images available yet.','muted'));
 for(const i of list){
  const btn=node('button',undefined,'item'+(i.id===selected?' selectedItem':''));
  const img=node('img',undefined,'thumb');img.loading='lazy';img.src='/api/images/'+i.id+'/content?thumb=1';img.alt='';
  const text=node('div');text.append(node('strong',mode==='history'?(i.id===i.root_id?'Original':'Version #'+i.id):i.label));
  text.append(node('small',date(i.created)+' · '+i.username));
  if(i.old_text)text.append(node('small',i.old_text+' → '+i.new_text));
  if(mode==='history')text.append(node('small',i.prompt+(i.parent_id?' · From #'+i.parent_id:'')));
  else text.append(node('small','Latest · #'+i.id));
  btn.append(img,text);btn.onclick=()=>{selected=i.id;showOriginal=false;closeDrawer();$('notice').hidden=true;if(location.hash.startsWith('#history'))showHistory(i.id);else {render();window.scrollTo(0,0);}};body.append(btn);
 }
}
$('openLibrary').onclick=()=>openDrawer('library');
$('viewHistory').onclick=()=>showHistory(selected);
$('closeDrawer').onclick=closeDrawer;
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer();};
$('overlay').oncancel=closeDrawer;
refresh().catch(e=>notice(e.message,true));
