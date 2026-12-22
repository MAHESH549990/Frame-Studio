// Create separate, visibly labelled planning copies. Never alter archive originals.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),sharp=require('sharp');
const root=path.join(__dirname,'data','site-audit');
const out=path.join(__dirname,'outputs','RWHS-labelled-planning-review');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const part=s=>String(s||'Unknown').replace(/[^\p{L}\p{N} _().,-]/gu,'_').trim().replace(/[. ]+$/,'').slice(0,70)||'Unknown';
const xml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
async function main(){
 try{await fs.access(out);throw Error('Output already exists. Move it before exporting again.');}catch(e){if(e.code!=='ENOENT')throw e;}
 const plan=JSON.parse(await fs.readFile(path.join(__dirname,'data/site-correction-plan.json'),'utf8'));
 const idx=JSON.parse(await fs.readFile(path.join(root,'v3-index.json'),'utf8'));
 const byId=new Map(),counts=new Map();
 for(const [sha,refs] of Object.entries(idx))for(const r of refs){byId.set(String(r.id),{sha,r});counts.set(sha,(counts.get(sha)||0)+1);}
 await fs.mkdir(out,{recursive:true});
 const originals=new Map(),results=[];let copied=0,edited=0;
 for(const p of Object.values(plan)){
  const src=byId.get(p.id),valid=/^[a-f0-9]{64}$/.test(p.sha||'')&&src?.sha===p.sha;
  const row={id:p.id,block:p.block,site:p.site,activity:p.activity,recordedAt:p.capturedAt,plannedAt:p.plannedAt,original:'',planningCopy:'',status:'',reason:''};
  results.push(row);
  if(!valid){row.status='Review';row.reason='Original mapping unavailable';continue;}
  let bytes,meta;
  try{
   bytes=await fs.readFile(path.join(root,'originals',p.sha));
   if(hash(bytes)!==p.sha)throw Error('Hash mismatch');
   meta=await sharp(bytes,{limitInputPixels:40000000}).metadata();
  }catch{row.status='Review';row.reason='Original unavailable or failed verification';continue;}
  const ext={jpeg:'jpg',png:'png',webp:'webp'}[meta.format];
  if(!ext){row.status='Review';row.reason='Unsupported image format';continue;}
  const repeated=counts.get(p.sha)>1;
  const flags=[...(p.flags||[])];
  if(repeated)flags.push('Repeated file: site assignment needs review');
  if(!p.block||p.block==='Unknown Block'||!p.site||p.site.startsWith('_'))flags.push('Unknown location');
  if(!originals.has(p.sha)){
   const folder=flags.length?'Needs-review':path.join(part(p.block),part(p.site),part(p.activity));
   const rel=path.join('Originals',folder,p.id+'-'+p.sha.slice(0,12)+'.'+ext);
   await fs.mkdir(path.dirname(path.join(out,rel)),{recursive:true});await fs.writeFile(path.join(out,rel),bytes);
   originals.set(p.sha,rel);copied++;
  }
  row.original=originals.get(p.sha).replaceAll('\\','/');
  const dt=String(p.plannedAt||''),day=dt.slice(0,10),clock=dt.slice(11,16);
  if(!/^2026-\d\d-\d\d \d\d:\d\d/.test(dt)||day<'2026-06-15'||day>(p.activity==='Post Survey'?'2026-07-07':'2026-07-03')||clock<'07:00'||clock>'18:00')flags.push('Plan outside allowed window or missing');
  if(flags.length){row.status='Review';row.reason=flags.join(' | ');continue;}
  const photo=await sharp(bytes,{limitInputPixels:40000000}).autoOrient().ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const w=photo.info.width,h=photo.info.height,canvasW=Math.max(600,w),band=90;
  const label=Buffer.from(`<svg width="${canvasW}" height="${band}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#17324d"/><text x="18" y="34" fill="white" font-family="Arial" font-size="22" font-weight="bold">PLANNING COPY - NOT A CAPTURE TIMESTAMP</text><text x="18" y="68" fill="white" font-family="Arial" font-size="19">Planned date &amp; time: ${xml(day+' '+clock)} | Record ${xml(p.id)}</text></svg>`);
  const rel=path.join('Planning copies',part(p.block),part(p.site),part(p.activity),p.id+'.jpg');
  await fs.mkdir(path.dirname(path.join(out,rel)),{recursive:true});
  await sharp(photo.data,{raw:{width:w,height:h,channels:4}}).extend({top:0,left:0,right:canvasW-w,bottom:band,background:'#17324d'}).composite([{input:label,left:0,top:h}]).jpeg({quality:88}).toFile(path.join(out,rel));
  row.planningCopy=rel.replaceAll('\\','/');row.status='Planning copy';row.reason='Simulated plan; not verified field time';edited++;
  if(edited%100===0)console.log('Planning copies',edited);
 }
 results.sort((a,b)=>a.block.localeCompare(b.block)||a.site.localeCompare(b.site)||a.activity.localeCompare(b.activity)||a.plannedAt.localeCompare(b.plannedAt));
 await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(results,null,2));
 await fs.writeFile(path.join(out,'README.txt'),'Originals are byte-for-byte archive copies. Planning copies have a visible planning label and use simulated Excel times. They do not establish when work occurred. Records with missing, conflicting or repeated mappings are held for review. No source timestamps were changed. See the workbook for the record list.\n');
 console.log(JSON.stringify({records:results.length,originals:copied,planningCopies:edited,review:results.length-edited}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
