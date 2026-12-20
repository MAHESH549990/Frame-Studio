let previous=false;
const timelineObserver=new ResizeObserver(()=>{
 const active=$('timeline').querySelector('.selectedItem');
 if(active&&active.offsetWidth)centerVersion(active);
});
timelineObserver.observe($('timeline'));
function centerVersion(active){
 const timeline=$('timeline');
 timeline.scrollLeft=active.offsetLeft-(timeline.clientWidth-active.offsetWidth)/2;
 timeline.scrollTop=active.offsetTop-(timeline.clientHeight-active.offsetHeight)/2;
}
function showHistory(id){
 const hash='#history'+(id?'/'+id:'');
 if(location.hash===hash)routePage();
 else location.hash=hash;
}
function routePage(){
 if(!user)return;
 closeDrawer();
 $('deletedStatus').hidden=true;
 const match=location.hash.match(/^#history(?:\/(\d+))?$/);
 const historyMode=!!match;
 if($('dashboard').hidden!==historyMode)window.scrollTo(0,0);
 $('dashboard').hidden=historyMode;
 $('historyPage').hidden=!historyMode;
 $('navEdit').classList.toggle('active',!historyMode);
 $('navHistory').classList.toggle('active',historyMode);
 const title=historyMode?'Image history':'Image editor';
 document.title='Frame Studio — '+title;
 document.querySelector('.breadcrumb').lastChild.textContent=' '+title;
 if(!historyMode){render();return}
 $('noHistory').hidden=!!images.length;
 document.querySelector('.historyLayout').hidden=!images.length;
 $('returnEditor').disabled=!images.length;
 if(!images.length)return;
 const item=images.find(i=>i.id===Number(match[1]))||images.find(i=>i.id===selected)||images[0];
 if(selected!==item.id){$('notice').hidden=true;$('prompt').value='';}
 selected=item.id;
 showOriginal=false;
 previous=false;
 const select=$('historyImage');
 select.replaceChildren();
 const latest=new Map();
 for(const i of images)if(!latest.has(i.root_id))latest.set(i.root_id,i);
 for(const i of latest.values())select.add(new Option(i.label+' · #'+i.root_id,i.id,false,i.root_id===item.root_id));
 const list=images.filter(i=>i.root_id===item.root_id);
 $('versionCount').textContent=list.length===1?'ORIGINAL ONLY':(list.length-1)+' SAVED EDIT'+(list.length===2?'':'S');
 const timeline=$('timeline');
 timeline.replaceChildren();
 for(const i of list){
  const btn=node('button',undefined,'item');
  const thumb=node('img',undefined,'thumb');
  thumb.alt='';thumb.loading='lazy';thumb.src='/api/images/'+i.id+'/content?thumb=1';
  const text=node('div');
  text.append(node('strong',i.parent_id?'Version #'+i.id:'Original upload'),node('small',date(i.created)));
  if(i.parent_id)text.append(node('small',i.old_text?i.old_text+' → '+i.new_text:i.prompt));
  if(i.id===selected){btn.classList.add('selectedItem');btn.setAttribute('aria-current','true');}
  btn.append(thumb,text);
  btn.onclick=()=>showHistory(i.id);
  timeline.append(btn);
 }
 const active=timeline.querySelector('.selectedItem');
 if(active)centerVersion(active);
 const hasChildren=list.some(row=>row.parent_id===item.id);
 $('removeActions').hidden=user.role!=='admin';
 $('deleteVersion').hidden=!item.parent_id||hasChildren;
 $('dependentHint').hidden=!item.parent_id||!hasChildren;
 $('deleteVersion').onclick=()=>confirmRemoval(item,[item]);
 $('deleteImage').onclick=()=>confirmRemoval(list.find(row=>row.id===item.root_id),list);
 $('compareTitle').textContent=item.label;
 $('baseline').hidden=!item.parent_id||item.parent_id===item.root_id;
 function compare(){
  const base=previous?item.parent_id:item.root_id;
  $('compareRoot').classList.toggle('selected',!previous);
  $('compareParent').classList.toggle('selected',previous);
  const pair=$('pair');
  pair.replaceChildren();
  function figure(id,caption){
   const fig=node('figure'),head=node('figcaption'),link=node('a','Download','textlink');
   link.href='/api/images/'+id+'/content';link.download='image-'+id+'.png';
   head.append(node('strong',caption),link);
   const full=node('a'),img=node('img');
   full.href=link.href;full.target='_blank';full.rel='noopener';full.title='View full size';
   img.alt=caption+' — '+item.label;img.src=link.href;
   full.append(img);fig.append(head,full);pair.append(fig);
  }
  figure(base,previous?'Previous #'+base:'Original');
  if(item.parent_id)figure(item.id,'Edited #'+item.id);
 }
 $('compareRoot').onclick=()=>{previous=false;compare()};
 $('compareParent').onclick=()=>{previous=true;compare()};
 compare();
 const changes=$('changes');
 changes.replaceChildren();
 if(item.parent_id){
  changes.append(node('div','CHANGE FROM #'+item.parent_id+' TO #'+item.id,'overline'));
  if(item.old_text!=null){
   const diff=node('div',undefined,'diff');
   diff.append(node('del',item.old_text),node('span','→'),node('ins',item.new_text));changes.append(diff);
  }
  changes.append(node('p',item.prompt,'instruction'));
 }else changes.append(node('strong',list.length===1?'No edits yet':'Original upload'));
 changes.append(node('p',(item.parent_id?'Edited':'Uploaded')+' by '+item.username+' · '+date(item.created),'muted'));
}
$('historyImage').onchange=e=>showHistory(Number(e.target.value));
$('returnEditor').onclick=()=>{location.hash='editor'};
window.addEventListener('hashchange',routePage);

function confirmRemoval(target,rows){
 if(!target||user?.role!=='admin')return;
 const whole=target.id===target.root_id;
 const modal=$('confirmDelete'),submit=$('confirmRemove'),cancel=$('cancelDelete');
 $('deleteTitle').textContent=whole?'Delete image and history?':'Delete version #'+target.id+'?';
 $('deleteDetail').textContent='“'+target.label+'” · '+(whole?
   'This removes the original and all saved edits ('+rows.length+' total), including their detected text and history.':
   'Only this edit will be removed. The original and other versions will stay.')+' This cannot be undone.';
 $('deleteError').hidden=true;
 cancel.onclick=()=>modal.close();
 modal.oncancel=e=>{if(submit.disabled)e.preventDefault()};
 submit.onclick=async()=>{
  submit.disabled=cancel.disabled=true;
  try{
   const expected=rows.map(({id,created})=>({id,created}));
   await api('/api/images/'+target.id,{method:'DELETE',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({root:target.root_id,expected})});
   modal.close();
   activeScan++;
   for(const row of rows)quickResults.delete(row.id);
   $('previewImage').removeAttribute('src');
   $('colorImage').removeAttribute('src');
   $('timeline').replaceChildren();
   $('pair').replaceChildren();
   $('changes').replaceChildren();
   $('historyImage').replaceChildren();
   $('phrases').replaceChildren();
   $('drawerContent').replaceChildren();
   $('notice').hidden=true;
   $('prompt').value='';
   images=images.filter(row=>whole?row.root_id!==target.id:row.id!==target.id);
   selected=target.parent_id||images[0]?.id||null;
   history.replaceState(null,'','#history'+(selected?'/'+selected:''));
   routePage();
   $('deletedStatus').textContent=whole?'Image and history deleted.':'Version deleted.';
   $('deletedStatus').hidden=false;
   window.scrollTo(0,0);
  }catch(err){
   $('deleteError').textContent=err.message;
   $('deleteError').hidden=false;
  }finally{submit.disabled=cancel.disabled=false;}
 };
 modal.showModal();
}
