const crypto = require('node:crypto');
const sharp = require('sharp');
const local = !process.env.DB_HOST;
let db, cloud;
async function init(dir) {
  if (local) {
    if (process.env.RENDER || process.env.DB_USER || process.env.CLOUDINARY_URL)
      throw Error('Missing DB_HOST');
    require('node:fs').mkdirSync(dir,{recursive:true});
    db=new (require('node:sqlite').DatabaseSync)(require('node:path').join(dir,'studio.sqlite'));
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  } else {
    for(const name of ['DB_USER','DB_PASSWORD'])
      if(!process.env[name]) throw Error('Missing '+name);
    if(process.env.CLOUDINARY_URL){
      cloud=require('cloudinary').v2;
      cloud.config({secure:true});
    }
    db=require('mysql2/promise').createPool({
      host:process.env.DB_HOST,port:4000,user:process.env.DB_USER,password:process.env.DB_PASSWORD,
      database:'test',ssl:{rejectUnauthorized:true,verifyIdentity:true},connectionLimit:5
    });
  }
  if(!local)await run('CREATE TABLE IF NOT EXISTS image_parts(image_id BIGINT, part_no INT, payload MEDIUMBLOB NOT NULL, PRIMARY KEY(image_id,part_no))');
  const id=local?'INTEGER PRIMARY KEY AUTOINCREMENT':'BIGINT PRIMARY KEY AUTO_INCREMENT';
  const bin=local?'BLOB':'VARCHAR(180)';
  for(const sql of [
    'users(id '+id+', username VARCHAR(40) UNIQUE NOT NULL)',
    'images(id '+id+', root_id BIGINT, parent_id BIGINT, label TEXT NOT NULL, prompt TEXT NOT NULL, created VARCHAR(32) NOT NULL, user_id BIGINT, bytes '+bin+' NOT NULL'+(local?'':', thumb BLOB')+')',
    'edits(image_id BIGINT PRIMARY KEY, old_text TEXT, new_text TEXT)',
    'scans(image_id BIGINT PRIMARY KEY, words '+(local?'TEXT':'LONGTEXT')+')'
  ]) await run('CREATE TABLE IF NOT EXISTS '+sql);
}
async function run(sql,...args){
  if(local)return db.prepare(sql).run(...args);
  const [r]=await db.execute(sql,args);
  return {lastInsertRowid:r.insertId};
}
async function all(sql,...args){
  return local?db.prepare(sql).all(...args):(await db.execute(sql,args))[0];
}
async function get(...args){return (await all(...args))[0];}
async function image(sql,id){
  const row=await get(sql,id);
  if(row&&!local){
    if(row.bytes==='tidb'){
      const parts=await all('SELECT payload FROM image_parts WHERE image_id=? ORDER BY part_no',id);
      if(!parts.length)throw Error('Image unavailable');
      row.bytes=Buffer.concat(parts.map(p=>p.payload));
      return row;
    }
    if(!cloud)throw Error('Cloud storage unavailable');
    const url=cloud.url(row.bytes,{type:'authenticated',sign_url:true,secure:true,format:'png'});
    const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('Image unavailable');
    row.bytes=Buffer.from(await response.arrayBuffer());
  }
  return row;
}
async function save(root,parent,label,prompt,user,bytes,edit){
  const sql='INSERT INTO images(root_id,parent_id,label,prompt,created,user_id,bytes) VALUES(?,?,?,?,?,?,?)';
  const args=[root,parent,label,prompt,new Date().toISOString(),user];
  if(local){
    db.exec('BEGIN');
    try{
      if(parent&&!db.prepare('SELECT id FROM images WHERE id=? AND root_id=?').get(parent,root))throw Error('Source image was removed.');
      const id=db.prepare(sql).run(...args,bytes).lastInsertRowid;
      if(!parent)db.prepare('UPDATE images SET root_id=id WHERE id=?').run(id);
      if(edit)db.prepare('INSERT INTO edits VALUES(?,?,?)').run(id,edit.from,edit.to);
      db.exec('COMMIT');
      return id;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  const thumb=await sharp(bytes).resize(160,110,{fit:'inside'}).webp().toBuffer();
  const asset=cloud?await new Promise((resolve,reject)=>{
    cloud.uploader.upload_stream({type:'authenticated',public_id:'frame-studio/'+crypto.randomUUID(),overwrite:false},
      (err,result)=>err?reject(err):resolve(result)).end(bytes);
  }):{public_id:'tidb'};
  const c=await db.getConnection();
  try{
    await c.beginTransaction();
    if(parent){
      await c.execute('SELECT id FROM images WHERE id=? FOR UPDATE',[root]);
      const [parents]=await c.execute('SELECT id FROM images WHERE id=? AND root_id=? FOR UPDATE',[parent,root]);
      if(!parents.length)throw Error('Source image was removed.');
    }
    const [r]=await c.execute(sql,[...args,asset.public_id]);
    const id=r.insertId;
    if(!cloud){
      const size=1024*1024;
      for(let offset=0;offset<bytes.length;offset+=size){
        await c.execute('INSERT INTO image_parts VALUES(?,?,?)',[id,offset/size,bytes.subarray(offset,offset+size)]);
      }
    }
    await c.execute('UPDATE images SET root_id=?,thumb=? WHERE id=?',[root??id,thumb,id]);
    if(edit)await c.execute('INSERT INTO edits VALUES(?,?,?)',[id,edit.from,edit.to]);
    await c.commit();
    return id;
  }catch(e){await c.rollback();throw e;}
  finally{c.release();}
}
// Lock the same original as save() and recheck exactly what the admin confirmed.
async function remove(root,id,expected){
  const check=rows=>{
    const targets=id===root?rows:rows.filter(row=>row.id===id);
    const confirmed=new Map(expected.map(e=>[e?.id,e?.created]));
    if(!targets.length||targets.length!==expected.length||
      targets.some(row=>confirmed.get(row.id)!==row.created)||
      (id!==root&&rows.some(row=>row.parent_id===id)))return false;
    return true;
  };
  const where=id===root?'root_id=?':'id=?';
  const children=' WHERE image_id IN (SELECT id FROM images WHERE '+where+')';
  const statements=['DELETE FROM scans'+children,'DELETE FROM edits'+children,
    ...(local?[]:['DELETE FROM image_parts'+children]),'DELETE FROM images WHERE '+where];
  const query='SELECT id,parent_id,created FROM images WHERE root_id=?';
  // Correction copies are referenced by the audit history and must remain available.
  const protectedSql='SELECT c.id FROM site_corrections c JOIN images i ON i.id=c.image_id WHERE '+(id===root?'i.root_id=?':'i.id=?')+' LIMIT 1';
  if(local){
    db.exec('BEGIN IMMEDIATE');
    try{
      if(!check(db.prepare(query).all(root))){db.exec('ROLLBACK');return false;}
      if(db.prepare(protectedSql).get(id)){db.exec('ROLLBACK');return false;}
      for(const sql of statements)db.prepare(sql).run(id);
      db.exec('COMMIT');
      return true;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  const c=await db.getConnection();
  try{
    await c.beginTransaction();
    await c.execute('SELECT id FROM images WHERE id=? FOR UPDATE',[root]);
    const [rows]=await c.execute(query+' FOR UPDATE',[root]);
    if(!check(rows)){await c.rollback();return false;}
    const [protectedRows]=await c.execute(protectedSql,[id]);
    if(protectedRows.length){await c.rollback();return false;}
    for(const sql of statements)await c.execute(sql,[id]);
    await c.commit();
    return true;
  }catch(e){await c.rollback();throw e;}
  finally{c.release();}
}

async function cacheScan(row,words){
  if(local){
    db.prepare('REPLACE INTO scans SELECT id,? FROM images WHERE id=? AND created=?').run(words,row.id,row.created);
    return;
  }
  const c=await db.getConnection();
  try{
    await c.beginTransaction();
    const [rows]=await c.execute('SELECT id FROM images WHERE id=? AND created=? FOR UPDATE',[row.id,row.created]);
    if(rows.length)await c.execute('REPLACE INTO scans VALUES(?,?)',[row.id,words]);
    await c.commit();
  }catch(e){await c.rollback();throw e;}
  finally{c.release();}
}
async function close(){if(!db)return;if(local)db.close();else await db.end();db=null;}
module.exports={init,run,all,get,image,save,local,remove,cacheScan,close};
