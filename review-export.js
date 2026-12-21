const AdmZip=require('adm-zip');
const crypto=require('node:crypto');

const escape=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const part=s=>(String(s||'Unknown').replace(/[^\p{L}\p{M}\p{N} -]/gu,'_').trim().slice(0,32)||'Unknown');
const quote=v=>{const s=String(v??'');return '"'+(/^\s*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"'};
function addReview(out,original,rows,result,name){
 const entries=new AdmZip(original).getEntries().filter(e=>!e.isDirectory&&/\.(jpe?g|png|webp)$/i.test(e.entryName));
 const csv=(file,values)=>out.addFile(file,Buffer.from('\ufeff'+values.map(r=>r.map(quote).join(',')).join('\r\n')));
 const records=rows.map((r,index)=>({...r,index,order:r.time||r.observed||r.stamp?.stamp||r.captured||'',
  key:JSON.stringify([r.block||r.stamp?.block||'',r.location||'',r.structure||'',r.cycle||''])}));
 records.sort((a,b)=>a.key.localeCompare(b.key,undefined,{numeric:true})||!a.order-!b.order||a.order.localeCompare(b.order)||a.index-b.index);
 const sequence=[['Photo path','Original path','Block','Site','Structure','Cycle','Activity','Start','End','Photo time','Confirmed','Duplicate candidate','SHA-256']];
 const issues=[['Status','Original photo or structure','Issue','Other record']];
 const findings=result.issues.map(i=>{
   issues.push([i.type,i.file,i.message,i.otherFile]);
   return '<tr><td>'+[i.type,i.file,i.message,i.otherFile].map(escape).join('</td><td>')+'</td></tr>';
 });
 let group='',number=0;
 const body=records.map((r,i)=>{
  if(group!==r.key){group=r.key;number++}
  const entry=entries[r.index],bytes=entry?.getData();
  if(!bytes||entry.entryName.slice(0,300)!==r.file||crypto.createHash('sha256').update(bytes).digest('hex')!==r.sha)throw Error('Archive mismatch');
  const [block,site,structure,cycle]=JSON.parse(r.key);
  const path='Photos/Block '+part(block)+'/Site '+part(site)+'/'+number+' RWHS '+part(structure)+' Cycle '+part(cycle)+'/'+String(i+1).padStart(4,'0')+' '+part(r.stage)+'.'+entry.entryName.split('.').pop().toLowerCase();
  out.addFile(path,bytes);
  sequence.push([path,r.file,block,site,structure,cycle,r.stage,r.time,r.endtime,r.observed||r.stamp?.stamp||r.captured,r.confirmed?'Yes':'No',r.duplicate,r.sha]);
  return '<tr><td><a href="'+escape(encodeURI(path))+'"><img loading="lazy" alt="Open photo" width="116" src="'+escape(encodeURI(path))+'"></a></td><td>'+
   [r.file,[block,site,structure,cycle].map(x=>x||'Unknown').join(' / '),r.stage||'Unclassified',r.time||'Unknown',r.endtime||'Unknown',r.observed||r.stamp?.stamp||r.captured||'Unknown',r.confirmed?'Confirmed':'Review',r.duplicate||''].map(escape).join('</td><td>')+'</td></tr>';
 });
 csv('sequence.csv',sequence);csv('issues.csv',issues);
 function table(head,items){return '<div><table><thead><tr><th>'+head.join('</th><th>')+'</th></tr></thead><tbody>'+items.join('')+'</tbody></table></div>'}
 const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RWHS review</title><style>body{font:15px/1.5 system-ui;background:#f6f7fc;color:#222444;margin:4%}div{overflow:auto;background:white;border-radius:12px;max-height:64vh}table{border-collapse:collapse;width:100%}th,td{padding:12px;text-align:left;border-bottom:1px solid #ddd;overflow-wrap:anywhere;min-width:110px}th{background:#283050;color:white;position:sticky;top:0}h2{color:#513abb}a{color:#513abb}</style>'+
 '<h1>'+escape(name)+'</h1><p>'+records.length+' photos · '+findings.length+' issues · '+escape(result.status)+'</p><p>Photos are grouped by block, site, structure and cycle. Sorting uses activity start, then photo time when start is missing. Undated photos appear last. Photo times do not establish work duration. Click a photo for its original pixels.</p>'+
 '<a href="#sequence">View sequence</a> · <a href="sequence.csv">Sequence CSV</a> · <a href="issues.csv">Issues CSV</a><p>'+escape(result.archiveNote)+'</p><h2>Check these records</h2>'+
 (findings.length?table(['Status','Photo or structure','Finding','Related photo'],findings):'No issues detected in the supplied labels.')+
 '<h2 id="sequence">Recorded sequence</h2>'+table(['Photo','Original path','Block / site / RWHS / cycle','Activity','Start','End','Photo time','Review','Possible repeat'],body);
 out.addFile('Open review.html',Buffer.from(html));
}
module.exports={addReview,quote};
