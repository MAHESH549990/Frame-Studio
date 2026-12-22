const fs=require('node:fs/promises');
const path=require('node:path');
const catalog=require('./v6-photo-catalog.json').filter(r=>r.block==='Hurda'&&r.site==='BAIRATHIYA');
const {archive}=require('./project-archive');
const {matches}=require('./v6-photo-browser');
async function main(){
 const source=archive(path.join(__dirname,'data'));
 const rows=new Map((await source.rows()).map(r=>[String(r.id),r]));
 const destination=path.join(process.env.USERPROFILE,'OneDrive','Original images','Source copies - Hurda - Bairathiya');
 await fs.mkdir(destination,{recursive:true});
 let saved=0,missing=0;
 for(const record of catalog){
  const row=rows.get(record.id);
  if(!matches(record,row)){missing++;continue}
  const bytes=await source.read(row.sha);
  const filename=path.basename(record.filename);
  if(!filename||filename!==record.filename){missing++;continue}
  try{await fs.writeFile(path.join(destination,filename),bytes,{flag:'wx'});saved++}
  catch(e){if(e.code==='EEXIST'){console.error('Existing file skipped:',filename);continue}throw e}
 }
 console.log(JSON.stringify({saved,missing,destination}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
