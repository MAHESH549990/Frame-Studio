const sharp=require('sharp');
const xml=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));

// Rasterize a reference string at a large size so fractional adjustments
// survive downsampling. Use the same face and stroke for its replacement.
async function glyphs(text,face,weight,stroke=0){
  const width=Math.ceil(60+Array.from(text).length*150);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="200"><rect width="100%" height="100%" fill="black"/>'+
    '<text x="22" y="143" font-family="'+face+', Noto Sans Devanagari, sans-serif" font-weight="'+weight+'" font-size="120" fill="white" stroke="'+(stroke<0?'black':'white')+'" stroke-linejoin="round" stroke-width="'+Math.abs(stroke)+'">'+xml(text)+'</text></svg>';
  return sharp(Buffer.from(svg)).trim({background:'black',threshold:3}).removeAlpha()
    .png().toBuffer({resolveWithObject:true});
}
async function raster(g,width,height){
  return sharp(g.data).resize(width,height,{fit:'fill'}).greyscale().raw().toBuffer();
}
const mass=mask=>mask.reduce((sum,a)=>sum+a,0)/(mask.length*255);
async function matchType({text,to,delta,cutoff,bw,bh,rgb}){
  const w=bw-5,h=bh-5;
  if(w<2||h<2)throw Error('Text is too small to measure.');
  // Compare identical words so a narrow "1" or open "C" cannot make
  // the replacement look lighter merely because it has fewer ink pixels.
  const width=Math.min(900,w),height=Math.min(100,h);
  const mask=Buffer.alloc(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const distance=delta[(2+Math.floor((y+.5)*h/height))*bw+2+Math.floor((x+.5)*w/width)];
    mask[y*width+x]=Math.round(255*Math.max(0,Math.min(1,(distance/cutoff-.12)/.88)));
  }
  const density=mass(mask);
  const faces=process.platform==='win32'?['Arial','Segoe UI','Calibri','Segoe UI Light']:['Liberation Sans','DejaVu Sans'];
  let best;
  for(const face of faces)for(const weight of ['normal','bold']){
    const g=await glyphs(text,face,weight);
    const sample=await raster(g,width,height);
    let loss=0;
    for(let i=0;i<mask.length;i++)loss+=Math.abs(mask[i]-sample[i]);
    const ratio=g.info.width/g.info.height;
    const coverage=mass(sample);
    const score=loss/(255*mask.length)+Math.abs(coverage-density)*.8+Math.abs(Math.log(ratio*h/w))*.12;
    if(!best||score<best.score)best={face,weight,score,coverage,g};
  }
  const {face,weight}=best;
  // Refine both lighter and heavier strokes to match the observed coverage.
  let stroke=0;
  if(Math.abs(density-best.coverage)>.009){
    let lo=density<best.coverage?(weight==='bold'?-7:-4):0,hi=lo?0:6;
    for(let step=0;step<4;step++){
      const mid=(lo+hi)/2;
      const test=await glyphs(text,face,weight,mid);
      const coverage=mass(await raster(test,width,height));
      if(Math.abs(coverage-density)<Math.abs(best.coverage-density)){
        best.coverage=coverage;best.g=test;stroke=mid;
      }
      if(coverage<density)lo=mid;else hi=mid;
    }
  }
  const next=await glyphs(to,face,weight,stroke);
  const scale=Math.min(1,best.g.info.width/next.info.width,best.g.info.height/next.info.height);
  const targetWidth=Math.max(1,Math.round(w*next.info.width/best.g.info.width*scale));
  const targetHeight=Math.max(1,Math.round(h*next.info.height/best.g.info.height*scale));
  if(targetHeight<Math.min(8,h))throw Error('Replacement would be too small to read. Try a shorter phrase.');
  const alpha=await raster(next,targetWidth,targetHeight);
  const pixels=Buffer.alloc(alpha.length*4);
  for(let i=0;i<alpha.length;i++){
    for(let c=0;c<3;c++)pixels[i*4+c]=rgb[c];
    pixels[i*4+3]=alpha[i];
  }
  return {input:pixels,raw:{width:targetWidth,height:targetHeight,channels:4},left:2,top:2+Math.floor((h-targetHeight)/2)};
}
module.exports={matchType};

