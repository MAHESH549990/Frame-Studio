const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const sharp=require('sharp');
test('labelled correction preserves the source and records a downloadable audit history',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'site-correction-test-'));
 const db=require('./storage');let server;
 t.after(async()=>{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  await db.close();fs.rmSync(dir,{recursive:true,force:true});
 });
 await db.init(dir);
 const original=await sharp({create:{width:640,height:360,channels:3,background:'#587a39'}}).png().toBuffer();
 const sha=crypto.createHash('sha256').update(original).digest('hex');
 const root=path.join(dir,'site-audit');fs.mkdirSync(path.join(root,'originals'),{recursive:true});
 fs.writeFileSync(path.join(root,'originals',sha),original);
 fs.writeFileSync(path.join(root,'v3-index.json'),JSON.stringify({[sha]:[{id:'17',block:'B',site:'S',activity:'Pre Survey',actual:'2026-06-16 09:00:00',proposedStart:'2026-06-16 10:00'}]}));
 const corrections=require('./site-corrections');await corrections.init(db);
 const app=require('express')();app.use(require('express').json());corrections.install(app,dir,db);
 server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/site-corrections';
 const post=body=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post({sha,recordId:'17',date:'2026-02-31',time:'10:00',reason:'Review'})).status,400);
 const response=await post({sha,recordId:'17',date:'2026-06-16',time:'10:00',reason:'Planning review'});
 assert.equal(response.status,201);const saved=await response.json();
 assert.equal(saved.originalRecorded,'2026-06-16 09:00:00');
 const history=await fetch(url+'/history/'+sha).then(r=>r.json());
 assert.equal(history.length,1);assert.equal(history[0].reason,'Planning review');
 const copy=Buffer.from(await (await fetch(url+'/copy/'+saved.id)).arrayBuffer());
 const info=await sharp(copy).metadata();assert.equal(info.height,446);
 const top=await sharp(copy).extract({left:0,top:0,width:640,height:360}).removeAlpha().raw().toBuffer();
 const source=await sharp(original).removeAlpha().raw().toBuffer();assert.deepEqual(top,source);
 assert.deepEqual(fs.readFileSync(path.join(root,'originals',sha)),original);
 const image=await db.get('SELECT id,created FROM images WHERE id=?',saved.imageId);
 assert.equal(await db.remove(saved.imageId,saved.imageId,[image]),false);
});
