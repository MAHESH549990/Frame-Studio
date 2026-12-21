// The model runs on this device. The server receives only a selection map and
// applies it to the stored original at its native resolution.
let visionReady;
async function loadSegmenter(){
 if(!visionReady)visionReady=(async()=>{
   const {FilesetResolver,InteractiveSegmenter}=await import('/vision/tasks.mjs');
   const wasm=await FilesetResolver.forVisionTasks('/vision/wasm');
   return InteractiveSegmenter.createFromModelPath(wasm,'/api/vision/object.task');
 })().catch(err=>{visionReady=null;throw err});
 return visionReady;
}

async function chooseObject(id,hex,previous,prompt){
 const dialog=$('selectObject'),canvas=$('objectCanvas'),hint=$('objectHint');
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 const match=$('matchColor'),zoomButton=$('detailZoom');
 match.checked=!previous&&/shirt|pants|trousers|dress|jeans|jacket|skirt|शर्ट|पैंट/i.test(prompt);
 let focus=null,zoomed=false,rawMask;
 const submit=$('previewObject'),tools=[...dialog.querySelectorAll('[data-tool]')];
 const src=new Image();
 src.src='/api/images/'+id+'/content';
 await src.decode();
 const scale=Math.min(1,1600/Math.max(src.naturalWidth,src.naturalHeight));
 const width=canvas.width=Math.max(1,Math.round(src.naturalWidth*scale));
 const height=canvas.height=Math.max(1,Math.round(src.naturalHeight*scale));
 ctx.drawImage(src,0,0,width,height);
 const original=ctx.getImageData(0,0,width,height);
 const frame=ctx.createImageData(width,height);
 let mask=previous?new Uint8Array(await previous.mask.arrayBuffer()):new Uint8Array(width*height);
 let strokes=[],undo=[],tool,pen,model,pending=false,result=null,closed=false;
 $('objectColor').value=hex;
 function magnify(){
   zoomButton.textContent=zoomed?'Zoom out':'Zoom in';
   const cx=focus?.x??.5,cy=focus?.y??.5;
   const pos=v=>Math.max(0,Math.min(1,(4*v-.5)/3))*100+'%';
   canvas.style.transformOrigin=pos(cx)+' '+pos(cy);
   canvas.style.transform=zoomed?'scale(4)':'none';
 }
 zoomButton.onclick=()=>{zoomed=!zoomed;magnify()};
 magnify();
 function filterMask(){
   if(!rawMask)return;
   mask=rawMask.slice();
   if(!match.checked)return;
   const pixels=original.data;
   const seeds=strokes.filter(s=>s.brushMode===1).map(s=>{
     const {x,y}=s.point[0];
     // Median of the tapped area resists isolated compression noise.
     const channels=[[],[],[]];
     for(let py=Math.max(0,Math.floor(y*height)-2);py<Math.min(height,Math.floor(y*height)+3);py++){
       for(let px=Math.max(0,Math.floor(x*width)-2);px<Math.min(width,Math.floor(x*width)+3);px++){
         const k=(py*width+px)*4;
         for(let c=0;c<3;c++)channels[c].push(pixels[k+c]);
       }
     }
     return channels.map(values=>values.sort((a,b)=>a-b)[values.length>>1]);
   });
   for(let i=0;i<mask.length;i++){
     if(!mask[i])continue;
     const k=i*4,r=pixels[k],g=pixels[k+1],b=pixels[k+2];
     let best=0;
     for(const [R,G,B] of seeds){
       const u=r-b,v=g-b,U=R-B,V=G-B;
       const factor=Math.max(.5,Math.min(2,(u*U+v*V)/(U*U+V*V+1)));
       const delta=(r+2*g+b-R-2*G-B)/4;
       const distance=Math.hypot(u-factor*U,v-factor*V,delta*(delta<0?.49:.25));
       const tolerance=19+Math.hypot(U,V)*.13;
       best=Math.max(best,Math.min(1,(tolerance-distance)/6));
     }
     mask[i]=Math.round(mask[i]*best);
   }
   // Retain only regions connected to positive taps, even if another detail
   // on the same subject has the same color.
   const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length);
   const radius=Math.min(3,Math.floor(Math.min(width,height)/360));
   function interior(i){
     if(mask[i]<90)return false;
     for(let j=1;j<=radius;j++){
       if(i%width<j||i%width>=width-j||!mask[i-j]||!mask[i+j]||!mask[i-j*width]||!mask[i+j*width])return false;
     }
     return true;
   }
   let count=0;
   function add(i){
     if(mask[i]&&!seen[i]&&interior(i)){seen[i]=1;queue[count++]=i;}
   }
   for(const stroke of strokes)if(stroke.brushMode===1){
     const {x,y}=stroke.point[0];
     const center=Math.floor(y*height)*width+Math.floor(x*width);
     for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)add(center+dy*width+dx);
   }
   for(let j=0;j<count;j++){
     const i=queue[j];
     if(i%width)add(i-1);
     if(i%width!==width-1)add(i+1);
     add(i-width);add(i+width);
   }
   if(!count)return;
   let start=0;
   for(let step=0;step<radius*2;step++){
     const end=count;
     for(let j=start;j<end;j++){
       const k=queue[j];
       for(const i of [k-width,k+width,k-1,k+1]){
         if(mask[i]&&!seen[i]&&Math.abs(i%width-k%width)<=1){seen[i]=1;queue[count++]=i}
       }
     }
     start=end;
   }
   for(let i=0;i<mask.length;i++)if(!seen[i])mask[i]=0;
 }
 match.onchange=()=>{filterMask();render()};
 function render(){
   frame.data.set(original.data);
   let selected=false;
   for(let i=0;i<mask.length;i++){
     if(!mask[i])continue;
     const k=i*4,a=.58*mask[i]/255;
     selected=true;
     frame.data[k]*=1-a;
     frame.data[k+1]=frame.data[k+1]*(1-a)+220*a;
     frame.data[k+2]=frame.data[k+2]*(1-a)+245*a;
   }
   ctx.putImageData(frame,0,0);
   match.disabled=pending||!rawMask;
   submit.disabled=pending||!selected;
   $('undoMask').disabled=pending||!undo.length;
   $('resetMask').disabled=pending||(!selected&&!strokes.length);
   for(const b of tools)b.disabled=pending;
 }
 function setTool(next){
   tool=next;
   const manual=tool==='paint'||tool==='erase';
   $('sizeRow').hidden=!manual;
   for(const b of tools)b.setAttribute('aria-pressed',String(b.dataset.tool===tool));
   hint.textContent=({include:'Tap inside the object. Only the highlighted area will change.',exclude:'Tap an unwanted area to exclude it from the AI selection.',paint:'Draw over missed areas to add them.',erase:'Draw over unwanted areas to restore the original.'})[tool];
 }
 function checkpoint(){
   if(undo.length>=6)undo.shift();
   undo.push({mask:mask.slice(),strokes:strokes.slice(),rawMask,matched:match.checked});
 }
 function point(e){
   const rect=canvas.getBoundingClientRect();
   return {x:Math.min(.999999,Math.max(0,(e.clientX-rect.left)/rect.width)),y:Math.min(.999999,Math.max(0,(e.clientY-rect.top)/rect.height))};
 }
 function paint(p){
   const r=Number($('brushSize').value)*width/(2*canvas.getBoundingClientRect().width);
   const dx=(p.x-pen.x)*width,dy=(p.y-pen.y)*height;
   const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/Math.max(1,r*.5)));
   for(let i=1;i<=steps;i++){
     const x=pen.x*width+dx*i/steps,y=pen.y*height+dy*i/steps;
     for(let yy=Math.max(0,Math.floor(y-r));yy<=Math.min(height-1,y+r);yy++){
       const span=Math.sqrt(Math.max(0,r*r-(yy-y)**2));
       mask.fill(tool==='paint'?255:0,yy*width+Math.max(0,Math.ceil(x-span)),yy*width+Math.min(width,Math.floor(x+span)+1));
     }
   }
   pen=p;
   render();
 }
 async function predict(p){
   if(tool==='exclude'&&!strokes.length){setTool('erase');return;}
   pending=true;render();
   hint.textContent=model?'Updating selection…':'Loading object selection… The first download can take a moment.';
   try{
     if(!model){
       model=await loadSegmenter();
       if(closed||!dialog.open)return;
       model.setImage(original);
     }
     const next=[...strokes,{brushMode:tool==='include'?1:2,point:[p],isCompleted:true}];
     const out=model.segment(next);
     try{
       const values=out.getAsFloat32Array();
       const nextMask=new Uint8Array(width*height);
       for(let y=0;y<height;y++){
         // Interpolate confidence at pixel centers before thresholding.
         const fy=Math.max(0,Math.min(out.height-1,(y+.5)*out.height/height-.5));
         const y0=Math.floor(fy),y1=Math.min(out.height-1,y0+1),dy=fy-y0;
         for(let x=0;x<width;x++){
           const fx=Math.max(0,Math.min(out.width-1,(x+.5)*out.width/width-.5));
           const x0=Math.floor(fx),x1=Math.min(out.width-1,x0+1),dx=fx-x0;
           const top=values[y0*out.width+x0]*(1-dx)+values[y0*out.width+x1]*dx;
           const bottom=values[y1*out.width+x0]*(1-dx)+values[y1*out.width+x1]*dx;
           const v=top*(1-dy)+bottom*dy;
           nextMask[y*width+x]=Math.max(0,Math.min(255,Math.round((v-.45)*850)));
         }
       }
       if(!nextMask.some(v=>v>=128))throw Error('Empty selection');
       checkpoint();rawMask=nextMask;strokes=next;filterMask();
       hint.textContent='Tap again to refine. Use Exclude or Erase to remove extra areas.';
     }finally{out.close();}
   }catch(err){
     if(closed)return;
     console.warn('Object selection:',err.message);
     setTool('paint');
     hint.textContent='AI selection unavailable. Brush over the object or retry AI select.';
   }finally{if(!closed){pending=false;render()}}
 }
 canvas.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0||pending)return;
   const p=point(e);
   if(tool==='include'||tool==='exclude'){if(!zoomed)focus=p;predict(p);return;}
   canvas.setPointerCapture(e.pointerId);
   checkpoint();rawMask=null;pen=p;paint(p);
 };
 canvas.onpointermove=e=>{if(pen&&e.isPrimary)paint(point(e))};
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{pen=null};
 tools.forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
 $('undoMask').onclick=()=>{if(undo.length){({mask,strokes,rawMask,matched:match.checked}=undo.pop());render()}};
 $('resetMask').onclick=()=>{checkpoint();rawMask=null;mask.fill(0);strokes=[];setTool('include');render()};
 $('exitObject').onclick=()=>dialog.close();
 submit.onclick=()=>{
   result={width,height,mask:new Blob([mask],{type:'application/octet-stream'}),hex:$('objectColor').value};
   dialog.close();
 };
 setTool(previous?'erase':'include');
 render();
 return new Promise(resolve=>{
   dialog.onclose=()=>{
     closed=true;match.onchange=null;
     canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=null;
     for(const btn of dialog.querySelectorAll('button'))btn.onclick=null;
     dialog.onclose=null;canvas.width=canvas.height=1;
     resolve(result);
   };
   dialog.showModal();
 });
}
