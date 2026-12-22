// Re-export planning copies inside the detected timestamp panel. The source
// timestamp remains visible. Unclear panel locations are held for review.
const fs=require('node:fs/promises'),path=require('node:path'),sharp=require('sharp');
const {renderCorrection}=require('./site-corrections');
const source=path.resolve('outputs/RWHS-labelled-planning-review');
const out=path.resolve('outputs/RWHS-panel-review');
const archive=path.resolve('data/site-audit');
const stamp=/(?:\d{1,2}[-./]\d{1,2}[-./]20\d\d|20\d\d[-./]\d{1,2}[-./]\d{1,2})[\s,T.]+\d{1,2}:\d\d/;
async function main(){
 try{await fs.access(out);throw Error('Output already exists.');}catch(e){if(e.code!=='ENOENT')throw e;}
 const rows=JSON.parse(await fs.readFile(path.join(source,'manifest.json'),'utf8'));
 // OCR text alone does not establish the full panel bounds. Require reviewed
 // coordinates so an incomplete crop cannot duplicate or cover a timestamp.
 const bounds=JSON.parse(await fs.readFile(path.resolve('data/verified-panel-bounds.json'),'utf8').catch(()=> '{}'));
 await fs.mkdir(out,{recursive:true});
 const copied=new Set();let count=0,held=0,cursor=0;
 async function run(){
  while(cursor<rows.length){
   const r=rows[cursor++],old=r.planningCopy;r.planningCopy='';
   if(r.original&&!copied.has(r.original)){
    const target=path.join(out,r.original);await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.copyFile(path.join(source,r.original),target);copied.add(r.original);
   }
   if(!old)continue;
   try{
    const panel=bounds[r.id];
    if(!panel)throw Error('Full timestamp panel needs review');
    const bytes=await fs.readFile(path.join(source,r.original));
    const meta=await sharp(bytes).metadata();
    if(meta.orientation&&meta.orientation!==1)throw Error('Orientation needs review');
    const planned=String(r.plannedAt).match(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d)/);
    if(!planned)throw Error('Missing planned time');
    const image=await renderCorrection(bytes,planned[1],planned[2],panel);
    const target=path.join(out,old);await fs.mkdir(path.dirname(target),{recursive:true});
    await sharp(image).jpeg({quality:90}).toFile(target);
    r.planningCopy=old;r.status='Planning copy';r.reason='Simulated plan; labelled inside selected panel. Panel location estimated from OCR.';
    if(++count%200===0)console.log('Panel copies',count);
   }catch(e){r.status='Review';r.reason=e.message;held++;}
  }
 }
 // Bound memory while processing full-resolution photos.
 await Promise.all(Array.from({length:3},run));
 await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(rows,null,2));
 await fs.writeFile(path.join(out,'README.txt'),'Originals are unchanged. Planning copies contain a labelled planned time within the selected timestamp panel. The panel location is estimated from OCR and needs visual review. Planning times are simulated, not capture times. Records without a readable panel are held for review.\n');
 console.log(JSON.stringify({records:rows.length,originals:copied.size,panelCopies:count,panelReview:held}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
