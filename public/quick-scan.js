// Use the decoded preview and a persistent browser worker so Render does not
// download every image a second time or queue three OCR passes per click.
const quickResults=new Map();
let ocrWorker,ocrQueue=Promise.resolve();
async function warmOcr(){
 if(!ocrWorker)ocrWorker=Tesseract.createWorker('eng+hin',1,{
   workerPath:'/ocr/dist/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang',
   workerBlobURL:false,errorHandler:()=>{}
 }).then(async worker=>{
   await worker.setParameters({tessedit_pageseg_mode:'11',user_defined_dpi:'150'});
   return worker;
 }).catch(err=>{ocrWorker=null;throw err});
 return ocrWorker;
}
function startFileScan(file){
 if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)return;
 const img=new Image(),url=URL.createObjectURL(file);
 img.src=url;
 let active=true;
 const task=readPreview(img,()=>active).catch(()=>null).finally(()=>URL.revokeObjectURL(url));
 return {file,task,cancel(){active=false}};
}
const uploads=new Map();
async function quickScan(id,current){
 const endpoint='/api/images/'+id+'/text';
 const list=lines=>lines.filter(row=>row.some(w=>w.confidence>=35&&/[\p{L}\p{N}]/u.test(w.text))).map(row=>row.map(w=>w.text).join(' '));
 if(quickResults.has(id))return list(quickResults.get(id));
 try{
   let lines;
   const staged=uploads.get(id);
   if(staged){
     uploads.delete(id);
     lines=await staged;
   }else{
     const saved=await api(endpoint+'?cached=1');
     if(saved||!current())return saved||[];
   }
   if(!current())return [];
   if(!lines)lines=await readPreview($('previewImage'),current);
   if(!current())return [];
   if(JSON.stringify(lines).length<50000){
     if(quickResults.size>=24)quickResults.delete(quickResults.keys().next().value);
     quickResults.set(id,lines);
   }
   return list(lines);
 }catch(err){
   if(!current())return [];
   $('scanStatus').textContent='Using server text detection…';
   return api(endpoint);
 }
}
function readPreview(img,current){
 const run=async()=>{
   if(!current())return [];
   const [worker]=await Promise.all([warmOcr(),img.decode()]);
   if(!current())return [];
   const W=img.naturalWidth,H=img.naturalHeight;
   if(W*H>20000000)throw Error('Image too large');
   async function pass(left,top,width,height,scale,threshold=false){
     const canvas=document.createElement('canvas');
     canvas.width=Math.max(1,Math.round(width*scale));
     canvas.height=Math.max(1,Math.round(height*scale));
     const ctx=canvas.getContext('2d',{willReadFrequently:true});
     ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
     ctx.drawImage(img,left,top,width,height,0,0,canvas.width,canvas.height);
     const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
     const a=pixels.data;
     for(let i=0;i<a.length;i+=4){
       const value=(a[i]+2*a[i+1]+a[i+2])>>2;
       a[i]=a[i+1]=a[i+2]=threshold?(value<105?0:255):value;
     }
     ctx.putImageData(pixels,0,0);
     const {data}=await worker.recognize(canvas,{}, {tsv:true});
     const rows=new Map(),sx=width/canvas.width,sy=height/canvas.height;
     for(const entry of data.tsv.trim().split('\n')){
       const f=entry.split('\t');
       if(f[0]!=='5'||!f[11]?.trim()||Number(f[10])<0)continue;
       const key=f.slice(1,5).join(':');
       if(!rows.has(key))rows.set(key,[]);
       const x=left+Math.round(f[6]*sx),y=top+Math.round(f[7]*sy);
       rows.get(key).push({x,y,w:Math.min(W-x,Math.max(1,Math.round(f[8]*sx))),h:Math.min(H-y,Math.max(1,Math.round(f[9]*sy))),text:f[11].trim(),confidence:+f[10]});
     }
     return [...rows.values()];
   }
   let lines=await pass(0,0,W,H,Math.min(1,1500/Math.max(W,H),Math.sqrt(1200000/(W*H))));
   if(!current())return [];
   if(W>=480&&H>=240){
     const width=Math.round(W*.27),height=Math.round(H*.25);
     const corner=await pass(0,H-height,width,height,Math.min(2,850/width,500/height),true);
     for(const row of corner){
       if(!row.some(w=>w.confidence>=45)||!row.some(w=>/^(?:utm|time|date|site|accuracy|elevation|note|address):|^\d{5,}m[EN]|^\d{1,4}[-./]\d\d[-./]\d{2,4}/i.test(w.text)))continue;
       const hit=w=>row.some(a=>Math.abs((w.y+w.h/2)-(a.y+a.h/2))<.55*Math.max(a.h,w.h)&&a.x<w.x+w.w&&w.x<a.x+a.w);
       lines=lines.map(old=>old.filter(w=>!hit(w))).filter(old=>old.length);
       lines.push(row);
     }
   }
   if(!current())return [];
   return lines.sort((a,b)=>a[0].y-b[0].y);
 };
 const task=ocrQueue.then(run);
 ocrQueue=task.catch(()=>{});
 return task;
}
