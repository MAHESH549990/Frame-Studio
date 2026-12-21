const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const valid=sha=>/^[a-f0-9]{64}$/.test(sha);
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
async function init(db){
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_project_files (sha VARCHAR(64), part_no INT, payload '+(db.local?'BLOB':'MEDIUMBLOB')+' NOT NULL, PRIMARY KEY(sha,part_no))');
 await db.run('CREATE TABLE IF NOT EXISTS rwhs_project_index (project VARCHAR(30) PRIMARY KEY, body '+(db.local?'TEXT':'LONGTEXT')+' NOT NULL)');
}
function archive(dir,db){
 const root=path.join(dir,'site-audit');
 const remote=db&&!db.local;
 async function read(sha,preview=false){
  if(!valid(sha))throw Error('Invalid file ID');
  const bytes=remote?Buffer.concat((await db.all('SELECT payload FROM rwhs_project_files WHERE sha=? AND part_no '+(preview?'=0':'>0')+' ORDER BY part_no',sha)).map(p=>Buffer.from(p.payload))):
   await fs.promises.readFile(path.join(root,preview?'previews':'originals',sha+(preview?'.jpg':'')));
  if(!bytes.length||(!preview&&digest(bytes)!==sha))throw Error('Missing or changed photo');
  return bytes;
 }
 let snapshot;
 async function rows(){
  if(snapshot&&Date.now()-snapshot.time<30000)return snapshot.rows;
  const text=remote?(await db.get('SELECT body FROM rwhs_project_index WHERE project=?','RWHS-v3'))?.body:await fs.promises.readFile(path.join(root,'v3-index.json'),'utf8');
  if(!text)throw Error('Project index unavailable');
  const index=JSON.parse(text),list=[];
  for(const [key,refs] of Object.entries(index)){
   const sha=valid(key)&& (remote?refs[0].available:fs.existsSync(path.join(root,'originals',key)))?key:'';
   for(const r of refs)list.push({...r,sha});
  }
  snapshot={time:Date.now(),rows:list};return list;
 }
 return {read,rows};
}
async function publish(dir,db){
 const source=archive(dir),rows=await source.rows(),index={};
 await init(db);
 const stored=new Set((await db.all('SELECT sha FROM rwhs_project_files WHERE part_no=0')).map(r=>r.sha));
 const pending=new Map();
 for(const row of rows){
  const key=row.sha||'unmatched';
  (index[key]??=[]).push({...row,available:!!row.sha});
  if(!row.sha||stored.has(key))continue;
  pending.set(key,row);
 }
 const keys=[...pending.keys()];let cursor=0,done=0;
 async function upload(){
 while(cursor<keys.length){
  const key=keys[cursor++];
  const data=await source.read(key),preview=await source.read(key,true);
  const put=(i,b)=>db.run('REPLACE INTO rwhs_project_files(sha,part_no,payload) VALUES(?,?,?)',key,i,b);
  for(let i=0;i*524288<data.length;i++)await put(i+1,data.subarray(i*524288,(i+1)*524288));
  // Preview is the completion marker for resumable uploads.
  await put(0,preview);stored.add(key);
  if(++done%100===0)console.log('Photos imported',done+rows.length-rows.length,'of',keys.length);
 }
 }
 await Promise.all(Array.from({length:8},upload));
 if(!rows.length||Object.keys(index).every(k=>!valid(k)))throw Error('No photos to publish');
 await db.run('REPLACE INTO rwhs_project_index(project,body) VALUES(?,?)','RWHS-v3',JSON.stringify(index));
 return rows.length;
}
module.exports={init,archive,publish};
if(require.main===module){
 const db=require('./storage'),dir=process.env.DATA_DIR||path.join(__dirname,'data');
 if(db.local)throw Error('TiDB settings missing. No files transferred.');
 db.init(dir).then(()=>publish(dir,db)).then(n=>{console.log(n,'records imported');process.exit(0)}).catch(e=>{console.error(e.code||e.message);process.exit(1)});
}
