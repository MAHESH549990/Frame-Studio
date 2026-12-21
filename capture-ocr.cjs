const {createWorker}=require('tesseract.js'),sharp=require('sharp'),fs=require('fs'),path=require('path');
const root='data/site-audit/',cache=root+'capture-ocr/';fs.mkdirSync(cache,{recursive:true});
const keys=Object.keys(require('./'+root+'v3-index.json')).filter(k=>fs.existsSync(root+'originals/'+k)&&!fs.existsSync(cache+k+'.json'));
sharp.concurrency(1);let index=0;
async function run(){
 const w=await createWorker('eng',1,{langPath:path.resolve('data/ocr'),cacheMethod:'none'});
 await w.setParameters({tessedit_pageseg_mode:'6',user_defined_dpi:'160'});
 try{while(index<keys.length){
 const i=index++,k=keys[i],file=root+'originals/'+k;
 try{
 const p=sharp(file);const {width,height}=await p.metadata();
 const h=Math.min(height,215),wide=Math.min(width,570);
 const buf=await p.extract({left:width-wide,top:height-h,width:wide,height:h}).greyscale().raw().toBuffer();
 const input=(left,top,width,height)=>sharp(buf,{raw:{width:wide,height:h,channels:1}}).extract({left,top,width,height});
 const right=await input(0,Math.max(0,h-116),wide,Math.min(105,h)).threshold(231).negate().png().toBuffer();
 const read=async b=>(await w.recognize(b)).data.text;
 const result={right:await read(right)};
 if(width>wide||!result.right.match(/\d{2}\/\d{2}/)){
  const lw=Math.min(width,425);
  const raw=await sharp(file).extract({left:0,top:height-h,width:lw,height:h}).greyscale().raw().toBuffer();
  let light=0;for(let y=0;y<h;y+=3){for(let x=0;x<Math.min(lw,190);x+=3)if(raw[y*lw+x]>158)light++}
  if(light>850||!result.right.match(/\d{2}\/\d{2}/))result.left=await read(await sharp(raw,{raw:{width:lw,height:h,channels:1}}).threshold(126).png().toBuffer());
 }
 fs.writeFileSync(cache+k+'.json',JSON.stringify(result));
 }catch(e){console.log(k,e.message)}
 if(i%250===0)console.log(i,keys.length);
 }}finally{await w.terminate()}
}
Promise.all(Array.from({length:5},run)).catch(e=>{console.error(e);process.exitCode=1});
