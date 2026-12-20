const sharp=require('sharp');
const path=require('node:path');
let session;
async function segment(image,rect,target){
 const ort=require('onnxruntime-node');
 session??=ort.InferenceSession.create(path.join(__dirname,'models','clothes.onnx'),process.env.RENDER?{intraOpNumThreads:1,enableCpuMemArena:false,enableMemPattern:false}:{intraOpNumThreads:4});
 const model=await session;
 const size=process.env.RENDER?256:512;
 const b=await sharp(image).extract(rect).resize(size,size,{fit:'fill'}).removeAlpha().raw().toBuffer();
 const n=size*size,x=new Float32Array(n*3);
 for(let c=0;c<3;c++)for(let i=0;i<n;i++)x[c*n+i]=(b[3*i+c]/255-[.485,.456,.406][c])/[.229,.224,.225][c];
 const out=await model.run({[model.inputNames[0]]:new ort.Tensor('float32',x,[1,3,size,size])});
 const {data,dims:[,classes,h,w]}=out[model.outputNames[0]];
 const prob=Buffer.alloc(w*h);
 for(let i=0;i<w*h;i++){
  let total=0;
  for(let c=0;c<classes;c++)total+=Math.exp(data[c*w*h+i]-data[target*w*h+i]);
  prob[i]=Math.round(255/total);
 }
 if(w===128&&h===128)return prob;
 return sharp(prob,{raw:{width:w,height:h,channels:1}}).resize(128,128).greyscale().raw().toBuffer();
}
function regions(prob){
 const found=[],seen=new Uint8Array(prob.length);
 for(let i=0;i<prob.length;i++){
  if(seen[i]||prob[i]<100)continue;
  const points=[i];seen[i]=1;
  let l=128,t=128,r=0,b=0;
  for(const p of points){
   const x=p%128,y=p>>7;
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
   for(const q of [p-128,p+128,p-1,p+1]){
    if(prob[q]>=100&&!seen[q]&&Math.abs(q%128-x)<=1){seen[q]=1;points.push(q)}
   }
  }
  if(points.length>=4)found.push({l,r,t,b,points});
 }
 return found.sort((a,b)=>b.points.length-a.points.length);
}

const colors={red:'dc3039',blue:'2165db',green:'259858',yellow:'f4c32e',pink:'ef77ae',purple:'8849cc',orange:'f27821',white:'ededeb',black:'26272a',grey:'88898c',gray:'88898c',navy:'203668',teal:'0d9596',brown:'865438',maroon:'872538',cyan:'24c8d8',beige:'d8c49c',violet:'854be6',turquoise:'32c2b0','light blue':'8ac7f2','dark blue':'193c96','dark green':'145937'};
const aliases={laal:'red',lal:'red',nila:'blue',neela:'blue',hara:'green',peela:'yellow',kala:'black',kaala:'black',safed:'white','लाल':'red','नीला':'blue','हरा':'green','काला':'black','सफेद':'white'};
function clothingRequest(prompt){
 if(/^(?:change|replace|edit|update)\s+(?:the text\s+)?["“]/i.test(prompt))return null;
 const p=prompt.toLowerCase();
 const names=p.match(/\b(?:t[ -]?shirts?|shirts?|tops?|hoodies?|jackets?|pants|trousers|jeans|dress|skirt)\b|टीशर्ट|शर्ट|पैंट/g);
 if(!names)return null;
 if(/don't|do not|never|mat karo|मत बदलो/.test(p)||names.length!==1)throw Error('Specify one garment to recolor.');
 const [target,label]=/pants|trousers|jeans|पैंट/.test(names[0])?[6,'Pants']:names[0]==='dress'?[7,'Dress']:names[0]==='skirt'?[5,'Skirt']:[4,'Shirt / top'];
 const palette=[...Object.keys(colors),...Object.keys(aliases)].sort((a,b)=>b.length-a.length);
 const matches=p.match(new RegExp('(?<![a-z0-9])(?:#[a-f0-9]{6}|'+palette.join('|')+')(?![a-z0-9])','g'))||[];
 if(!matches.length||matches.length>2)throw Error('Name a color, for example “Make the shirt blue” or use #2165db.');
 const color=aliases[matches.at(-1)]||matches.at(-1);
 const hex=colors[color]||color.slice(1);
 return {target,label,color,rgb:hex.match(/../g).map(x=>parseInt(x,16))};
}
const clamp=(v,max=255)=>Math.max(0,Math.min(max,v));
function square(cx,cy,size,W,H){
 const side=Math.min(W,H,Math.round(size));
 return {left:clamp(Math.round(cx-side/2),W-side),top:clamp(Math.round(cy-side/2),H-side),width:side,height:side};
}
function candidates(p,rect){
 return regions(p).filter(r=>r.points.length>=32).map(r=>({
  ...r,rect,p,cx:rect.left+(r.l+r.r+1)*rect.width/256,cy:rect.top+(r.t+r.b+1)*rect.height/256,
  size:Math.max((r.r-r.l+1)*rect.width,(r.b-r.t+1)*rect.height)/128
 }));
}
async function locate(buf,W,H,target,focus){
 const small=Math.min(W,H);
 const scan=async rect=>candidates(await segment(buf,rect,target),rect);
 if(focus&&![focus.x,focus.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error('Invalid selection.');
 const x=focus?.x*W,y=focus?.y*H;
 const first=focus?square(x,y,small*.48,W,H):{left:0,top:0,width:W,height:H};
 let list=await scan(first);
 if(!focus&&!list.length&&Math.max(W,H)>small*1.2){
   for(const f of [0,1])list.push(...await scan(square(W*f,H*f,small,W,H)));
 }
 if(focus){
   list=list.filter(r=>x>=r.rect.left+r.l*r.rect.width/128&&x<=r.rect.left+(r.r+1)*r.rect.width/128&&y>=r.rect.top+r.t*r.rect.height/128&&y<=r.rect.top+(r.b+1)*r.rect.height/128);
 }
 list.sort((a,b)=>b.points.length-a.points.length);
 const best=list[0];
 if(!best)throw Error('Garment not detected. Click inside the clothing on the image and try again.');
 if(!focus&&list.some(r=>r.points.length>best.points.length*.55&&Math.hypot(r.cx-best.cx,r.cy-best.cy)>best.size*.6))throw Error('Multiple garments detected. Click the one to change on the image.');
 if(best.size<small*.37){
   const detail=await scan(square(best.cx,best.cy,best.size*3,W,H));
   const refined=detail.find(r=>Math.hypot(r.cx-best.cx,r.cy-best.cy)<best.size*.42&&r.size<best.size*1.65&&r.size>best.size*.48);
   if(!refined)throw Error('Could not confirm the garment. Click its center and retry.');
   return refined;
 }
 return best;
}
async function recolor(buf,request,focus){
 const {data,info}=await sharp(buf).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const {width:W,height:H}=info;
 const {points,p,rect}=await locate(buf,W,H,request.target,focus).finally(async()=>{
  if(process.env.RENDER&&session){const active=session;session=null;await (await active).release();}
 });
 const small=Buffer.alloc(128*128);
 for(const k of points)small[k]=p[k];
 const mask=await sharp(small,{raw:{width:128,height:128,channels:1}}).resize(rect.width,rect.height,{fit:'fill'}).greyscale().raw().toBuffer();
 let sum=0,count=0;
 const index=i=>4*((rect.top+Math.floor(i/rect.width))*W+rect.left+i%rect.width);
 const light=k=>.299*data[k]+.587*data[k+1]+.114*data[k+2];
 for(let i=0;i<mask.length;i++)if(mask[i]>170){sum+=light(index(i));count++}
 if(count<50)throw Error('The garment is too small to identify reliably.');
 const mean=sum/count;
 for(let i=0;i<mask.length;i++){
  if(mask[i]<125)continue;
  const k=index(i),a=clamp((mask[i]-125)/95,1),d=light(k)-mean;
  for(let c=0;c<3;c++){
    const val=request.rgb[c];
    const shade=clamp(val+d*(.4+.65*val/255));
    data[k+c]=Math.round(data[k+c]*(1-a)+shade*a);
  }
 }
 return {buffer:await sharp(data,{raw:{width:W,height:H,channels:4}}).png().toBuffer(),from:request.label,to:request.color};
}
module.exports={clothingRequest,recolor};
