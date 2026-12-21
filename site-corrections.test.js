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
 const original=await sharp(Buffer.from('<svg width="640" height="360"><defs><linearGradient id="g"><stop stop-color="#587a39"/><stop offset="1" stop-color="#385a9f"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><rect x="10" y="210" width="300" height="130" fill="#eeeeee"/><text x="18" y="240" font-size="18">Time: 2026-06-16 09:00</text></svg>')).png().toBuffer();
 const sha=crypto.createHash('sha256').update(original).digest('hex');
 const root=path.join(dir,'site-audit');fs.mkdirSync(path.join(root,'originals'),{recursive:true});
 fs.writeFileSync(path.join(root,'originals',sha),original);
 fs.writeFileSync(path.join(root,'v3-index.json'),JSON.stringify({[sha]:[{id:'17',block:'B',site:'S',activity:'Pre Survey',actual:'2026-06-16 09:00:00',proposedStart:'2026-06-16 10:00'}]}));
 fs.writeFileSync(path.join(dir,'site-correction-plan.json'),JSON.stringify({'17':{sha,plannedAt:'2026-06-17 10:00:00',flags:[]}}));
 const corrections=require('./site-corrections');await corrections.init(db);
 const app=require('express')();app.use(require('express').json());corrections.install(app,dir,db);
 server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/site-corrections';
 const catalog=await fetch(url+'/catalog?q=Pre%20Survey').then(r=>r.json());
 assert.equal(catalog.total,1);assert.equal(catalog.records[0].sha,sha);
 const mapped=await fetch(url+'/sources/'+sha).then(r=>r.json());
 assert.equal(mapped.records[0].planned,'2026-06-17 10:00:00');
 const post=body=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post({sha,recordId:'17',date:'2026-02-31',time:'10:00',reason:'Review'})).status,400);
 const panel={left:10,top:210,width:300,height:130};
 assert.equal((await post({sha,recordId:'17',date:'2026-06-16',time:'10:00',reason:'Review',panel:{...panel,left:600}})).status,400);
 const response=await post({sha,recordId:'17',date:'2026-06-16',time:'10:00',reason:'Planning review',panel});
 assert.equal(response.status,201);const saved=await response.json();
 assert.equal(saved.originalRecorded,'2026-06-16 09:00:00');
 const history=await fetch(url+'/history/'+sha).then(r=>r.json());
 assert.equal(history.length,1);assert.equal(history[0].reason,'Planning review');
 const copy=Buffer.from(await (await fetch(url+'/copy/'+saved.id)).arrayBuffer());
 const info=await sharp(copy).metadata();assert.equal(info.height,360);assert.equal(info.width,640);
 const top=await sharp(copy).removeAlpha().raw().toBuffer();
 const source=await sharp(original).removeAlpha().raw().toBuffer();
 for(let y=0;y<360;y++)for(let x=0;x<640;x++){
  if(x>=10&&x<310&&y>=210&&y<340)continue;
  const p=(y*640+x)*3;assert.deepEqual(top.subarray(p,p+3),source.subarray(p,p+3));
 }
 assert.notDeepEqual(top,source);
 assert.deepEqual(history[0].panel,panel);assert.equal(history[0].layout,'labelled-panel');
 assert.deepEqual(fs.readFileSync(path.join(root,'originals',sha)),original);
 const image=await db.get('SELECT id,created FROM images WHERE id=?',saved.imageId);
 assert.equal(await db.remove(saved.imageId,saved.imageId,[image]),false);
});
