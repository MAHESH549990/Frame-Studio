const icons={
 more:'<path stroke-width="4" d="M5 12h.01M12 12h.01M19 12h.01"/>',
 expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
 photo:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m5 19 5-5 3 2 4-5 4 5"/>',
 edit:'<path d="m4 20 4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z"/><path d="m13 6 5 5"/>',
 layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
 history:'<path d="M3 12a9 9 0 1 0 3-6.7L3 9m0-6v6h6m3-3v6l4 2"/>',
 users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m2-15a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5v1"/>',
 logout:'<path d="M10 4H5v16h5m5-13 5 5-5 5m5-5H9"/>',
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
const menu=$('mobileNav'),rail=document.querySelector('.rail');
function layout(){
 menu.close();
 (mobile.matches?menu:$('app')).prepend(rail);
 $('detected').open=!mobile.matches;
}
mobile.addEventListener('change',layout);
layout();
$('menuToggle').onclick=()=>{menu.showModal();$('menuToggle').setAttribute('aria-expanded','true')};
menu.onclose=()=>$('menuToggle').setAttribute('aria-expanded','false');
menu.onclick=e=>{if(e.target===menu)menu.close()};
rail.addEventListener('click',e=>{if(e.target.closest('button'))menu.close()},true);
const zoom=$('zoom');
$('expand').onclick=()=>{zoom.querySelector('img').src=$('previewImage').src;zoom.showModal()};
zoom.onclick=e=>{if(e.target===zoom||e.target.closest('button'))zoom.close()};
zoom.onclose=()=>zoom.querySelector('img').removeAttribute('src');
$('chooseImage').onclick=()=>openDrawer('library');
let user=null,images=[],selected=null,showOriginal=false,drawerMode='';
async function api(url,options={}){
 const r=await fetch(url,options);
 let data;try{data=await r.json();}catch{throw new Error('Unexpected server response.');}
 if(r.status===401&&user)signIn();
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
 $('emptyCanvas').querySelector('p').hidden=user.role!=='admin';
 if(!current){$('imageTitle').textContent='Image preview';$('download').hidden=true;return;}
 const id=showOriginal?current.root_id:current.id;
 $('previewImage').src='/api/images/'+id+'/content';
 if(user.role!=='viewer')detect(id);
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
 if(!deep)box.textContent='Reading text…';
 try{
  const phrases=deep?await post('/api/images/'+id+'/rescan'):await quickScan(id,()=>serial===activeScan);
  if(deep)quickResults.delete(id);
  if(serial!==activeScan)return;
  summary.textContent='Detected text · '+phrases.length;
  if(deep)$('scanStatus').textContent='Scan complete · '+phrases.length+' lines detected. Check the text before editing.';
  $('rescan').hidden=deep;
  box.textContent=phrases.length?'':'No clear text detected. Try a higher resolution image.';
  const date=phrases.join(' ').match(/\b(?:\d{1,2}[-./]\d{1,2}[-./]\d{4}|\d{4}[-./]\d{1,2}[-./]\d{1,2})\b/);
  const hasZone=phrases.some(s=>/^UTM\s*:/i.test(s));
  const hasSite=phrases.some(s=>/^site\s*:/i.test(s));
  $('prompt').placeholder=hasSite&&date?'Date to 26/06/2026\nAddress to Jaipur\nTime to 18:45:00':hasZone?'UTM to 45':date?'Date to 07-27-2024':'Title to Autumn Market';
  function fieldButton(label,value){
   const pick=node('button',label+' · '+value);
   pick.onclick=()=>{
    const f=$('prompt');
    f.value=(f.value.trim()?f.value.trim()+'\n':'')+label+' to ';
    f.focus();
   };
   box.append(pick);
  }
  if(date){
   fieldButton('Date',date[0]);
  }
  for(const phrase of phrases){
   const field=phrase.match(/^([^:：=]+?)\s*[:：=]\s+(.+)$/);
   if(field&&!/[:：=]\s/.test(field[2])&&phrases.filter(s=>s.toLowerCase().startsWith(field[1].toLowerCase()+':')).length<2){
    if(/^(time|date)$/i.test(field[1])){
     const clock=field[2].match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/);
     if(clock){fieldButton('Time',clock[0]);continue;}
     if(date)continue;
    }else{
     fieldButton(field[1],field[2]);
     continue;
    }
   }
   const pick=node('button',phrase);
   pick.onclick=()=>{
    const field=$('prompt');
    field.value='Change “'+phrase+'” to “”';
    field.focus();field.setSelectionRange(field.value.length-1,field.value.length-1);
   };
   box.append(pick);
  }
 }catch(err){if(serial===activeScan){summary.textContent='Detected text · Try again';(deep?$('scanStatus'):box).textContent=err.message;}}
 finally{if(serial===activeScan)$('rescan').disabled=false;}
}
async function enter(u){
 $('editForm').hidden=$('detected').hidden=u.role==='viewer';
 document.querySelector('.editor h2').textContent=u.role==='viewer'?'View only':'Describe your change';
 document.querySelector('.editor p').textContent=u.role==='viewer'?'Browse versions and download images.':'Choose a detected field below or type its name and new value.';
 $('app').inert=false;user=u;$('loginOverlay').hidden=true;$('accountName').textContent=u.username;$('avatar').textContent=u.username[0].toUpperCase();
 $('navUsers').hidden=u.role!=='admin';await refresh();
}
function signIn(){quickResults.clear();uploads.clear();$('selectObject').close();$('colorPreview').close();$('confirmDelete').close();menu.close();zoom.close();$('app').inert=true;activeScan++;$('previewImage').removeAttribute('src');$('drawerContent').replaceChildren();$('prompt').value='';$('notice').hidden=true;showOriginal=false;user=null;selected=null;images=[];$('loginOverlay').hidden=false;closeDrawer();$('password').value='';}
$('loginForm').onsubmit=async e=>{
 e.preventDefault();$('loginError').hidden=true;
 try{const u=await post('/api/login',{username:$('username').value,password:$('password').value});$('password').value='';await enter(u);}
 catch(err){$('loginError').textContent=err.message;$('loginError').hidden=false;}
};
$('logout').onclick=async()=>{try{await post('/api/logout');}finally{signIn();}};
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
    ...request,prompt:manual?$('prompt').value.trim():prompt,objectTool:manual,
    lines:quickResults.get(request.id),originalLines:source.root_id!==request.id?quickResults.get(source.root_id):undefined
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
 menu.close();drawerMode=mode;$('overlay').hidden=false;$('drawerContent').replaceChildren();
 $('drawerTitle').textContent=mode==='library'?'Image library':mode==='history'?'Version history':'Manage users';
 const body=$('drawerContent');$('overlay').showModal();body.parentElement.scrollTop=0;
 if(mode==='users'){
  const form=node('form');form.append(node('p','Create an account for this workspace.','muted'));
  const un=node('input');un.placeholder='Username';un.setAttribute('aria-label','Username');un.required=true;un.minLength=3;
  const pw=node('input');pw.type='password';pw.setAttribute('aria-label','Password');pw.placeholder='Password (12+ characters)';pw.required=true;pw.minLength=12;pw.autocomplete='new-password';
  const role=node('select');role.append(new Option('Viewer · read and download','viewer'),new Option('Editor · edit text and download','editor'));role.setAttribute('aria-label','Role');
  const btn=node('button','Create account','primary');const msg=node('div','','notice');msg.hidden=true;
  form.append(un,pw,role,btn,msg);form.onsubmit=async e=>{e.preventDefault();try{await post('/api/users',{username:un.value,password:pw.value,role:role.value});msg.textContent='Account created.';msg.className='notice';un.value='';pw.value='';}catch(err){msg.textContent=err.message;msg.className='notice error';}msg.hidden=false;};body.append(form);return;
 }
 if(mode==='library'&&user?.role==='admin'){
  const form=node('form');form.append(node('p','Add an original image to the workspace.','muted'));
  const label=node('input');label.placeholder='Image label';label.setAttribute('aria-label','Image label');label.required=true;label.maxLength=100;
  let staged;
  const file=node('input');file.type='file';file.onchange=()=>{
   staged?.cancel();staged=startFileScan(file.files[0]);
  };file.setAttribute('aria-label','Choose image');file.accept='image/png,image/jpeg,image/webp';file.required=true;
  const btn=node('button','Store image','primary');const msg=node('div','','notice');msg.hidden=true;
  form.append(label,file,btn,msg);form.onsubmit=async e=>{
   e.preventDefault();btn.disabled=file.disabled=true;
   try{const fd=new FormData();fd.append('label',label.value);fd.append('image',file.files[0]);const r=await api('/api/images',{method:'POST',body:fd});selected=r.id;showOriginal=false;
     if(staged&&staged.file===file.files[0]){
       uploads.set(r.id,staged.task);
       setTimeout(()=>uploads.delete(r.id),30000);
     }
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
$('navEdit').onclick=()=>{closeDrawer();location.hash='editor';};
$('navLibrary').onclick=$('openLibrary').onclick=()=>openDrawer('library');
$('navHistory').onclick=$('viewHistory').onclick=()=>showHistory(selected);
$('navUsers').onclick=()=>openDrawer('users');
$('closeDrawer').onclick=closeDrawer;
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer();};
$('overlay').oncancel=closeDrawer;
(async()=>{try{await enter(await api('/api/me'));}catch{signIn();}})();
