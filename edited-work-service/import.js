const fs=require('fs'),path=require('path');
const source=path.join(process.env.USERPROFILE,'OneDrive','copy_images');
const base=process.env.EDITED_WORK_URL,view=process.env.GALLERY_TOKEN,upload=process.env.GALLERY_UPLOAD_TOKEN;
if(!base||!view||!upload||!/^https:\/\//i.test(base))throw Error('Set EDITED_WORK_URL (HTTPS), GALLERY_TOKEN and GALLERY_UPLOAD_TOKEN.');
(async()=>{
 const local=await fetch('http://127.0.0.1:3006/copies');
 if(!local.ok)throw Error('Local planning gallery unavailable.');
 const rows=await local.json();let uploaded=0,review=0,failed=0;
 const catalog=require('../v6-photo-catalog.json').filter(r=>r.block==='Hurda'&&r.site==='AMRATIYA - BALAJI TALAB').map(({id,block,site,activity,filename})=>({id,block,site,activity,filename}));
 const initial=await fetch(new URL('/api/expected',base),{method:'POST',headers:{Authorization:'Bearer '+view,'x-upload-key':upload,'Content-Type':'application/json'},body:JSON.stringify({records:catalog}),signal:AbortSignal.timeout(90000)});
 if(!initial.ok)throw Error('Workbook record import failed with HTTP '+initial.status);
 for(const r of rows.filter(r=>r.key)){
  if(r.status!=='Visual match'||!r.id||!r.copy||path.basename(r.copy)!==r.copy){review++;continue}
  const bytes=await fs.promises.readFile(path.join(source,r.copy));
  const form=new FormData();
  for(const [key,value] of Object.entries({block:r.block,site:r.site,activity:r.activity,recordId:r.id}))form.append(key,value);
  form.append('photo',new Blob([bytes]),r.original||r.copy);
  try{const res=await fetch(new URL('/api/photos',base),{method:'POST',headers:{Authorization:'Bearer '+view,'x-upload-key':upload},body:form,signal:AbortSignal.timeout(90000)});
   if(!res.ok){failed++;console.error('Upload failed for REC'+r.id+' HTTP '+res.status);continue}uploaded++;
  }catch{failed++;console.error('Upload failed for REC'+r.id)}
 }
 console.log('Uploaded:',uploaded,'Needs review:',review,'Failed:',failed);
 if(failed)process.exitCode=1;
})().catch(e=>{console.error(e.message);process.exitCode=1});
