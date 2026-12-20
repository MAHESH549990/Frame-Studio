const {chromium}=require('playwright-core'),sharp=require('sharp'),fs=require('fs'),assert=require('assert/strict');
const dir=fs.mkdtempSync(require('path').join(require('os').tmpdir(),'object-test-'));
const server=require('child_process').spawn(process.execPath,['server.js'],{env:{...process.env,DATA_DIR:dir,PORT:'3198',NODE_ENV:'development',ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'test-only-secret'},windowsHide:true});
server.stderr.pipe(process.stderr);
(async()=>{
 await new Promise(resolve=>server.stdout.once('data',resolve));
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:390,height:844}});
 p.on('pageerror',console.error);p.on('console',m=>{if(m.text().startsWith('Object selection:'))console.log(m.text())});
 p.setDefaultTimeout(60000);
 const origin='http://127.0.0.1:3198';
 await p.goto(origin);
 await p.fill('#username','admin');await p.fill('#password','test-only-secret');await p.click('#loginForm button');
 await p.waitForSelector('#loginOverlay',{state:'hidden'});
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><defs><radialGradient id="c" cx=".35" cy=".35" r=".7"><stop stop-color="#ff9077"/><stop offset="1" stop-color="#a42012"/></radialGradient></defs><rect width="480" height="320" fill="#eee"/><circle cx="150" cy="160" r="96" fill="url(#c)"/><rect x="300" y="70" width="125" height="175" rx="15" fill="#c64231"/></svg>';
 const photo=process.env.TEST_PHOTO;const b=await sharp(photo||Buffer.from(svg)).png().toBuffer();
 await p.click('#openLibrary');await p.fill('[placeholder="Image label"]','Test ball');
 const begin=Date.now();
 await p.setInputFiles('input[type=file]',{name:'ball.png',mimeType:'image/png',buffer:b});
 await p.click('#drawerContent form button');await p.waitForSelector('#overlay',{state:'hidden'});
 if(photo){
   const ready=Date.now();
   await p.waitForFunction(()=>!document.querySelector('#rescan').disabled);
   console.log('OCR after upload ms',Date.now()-ready,'including local upload',Date.now()-begin);
   assert.ok(await p.locator('#phrases button').count());
   const cachedStart=Date.now();
   await p.click('#originalTab');
   await p.waitForFunction(()=>!document.querySelector('#rescan').disabled);
   console.log('Repeat detection ms',Date.now()-cachedStart);
   await p.click('#currentTab');
 }
 await p.fill('#prompt',photo?'Change shirt color to blue':'Make the ball blue');await p.click('#apply');await p.waitForSelector('#objectCanvas');
 const click=async()=>{const box=await p.locator('#objectCanvas').boundingBox();await p.mouse.click(box.x+box.width*(photo ? Number(process.env.TEST_X||.633) : 150/480),box.y+box.height*(photo ? Number(process.env.TEST_Y||.4) : .5))};
 await click();
 await p.waitForFunction(()=>!document.querySelector('#previewObject').disabled||document.querySelector('#objectHint').innerText.includes('unavailable'));
 console.log(await p.innerText('#objectHint'));

 assert.equal(await p.isEnabled('#previewObject'),true);
 await p.click('#previewObject');await p.waitForSelector('#saveColor:enabled');
 if(photo){
   const img=await p.request.get(origin+await p.locator('#colorImage').getAttribute('src'));
   assert.ok(img.ok());
   const saved=await sharp(await img.body()).metadata();
   assert.equal(saved.width,(await sharp(b).metadata()).width);
   await p.click('#cancelColor');return;
 }
 await p.click('#refineColor');await p.click('#previewObject');await p.click('#saveColor');
 await p.getByText(/Saved a new version/).waitFor();
 const raw=async b=>sharp(b).removeAlpha().raw().toBuffer();
 const a=await raw(b),out=await raw(await (await p.request.get(origin+'/api/images/3/content')).body());
 let tp=0,fp=0,fn=0;
 for(let i=0;i<480*320;i++){
   const inside=Math.hypot(i%480+.5-150,Math.floor(i/480)+.5-160)<96;
   const changed=out[3*i]!==a[3*i]||out[3*i+1]!==a[3*i+1]||out[3*i+2]!==a[3*i+2];
   if(inside){if(changed)tp++;else fn++}else if(changed)fp++;
 }
 console.log({tp,fp,fn,iou:tp/(tp+fp+fn)});
 assert.ok(tp/(tp+fp+fn)>.95);
 await p.click('#objectPrompt');await p.click('[data-tool=paint]');await click();await p.click('#undoMask');
 assert.equal(await p.isEnabled('#previewObject'),false);
 await click();await p.click('#previewObject');await p.click('#cancelColor');
 await p.getByText('No changes saved.').waitFor();
 console.log('Recolor workflow passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.kill())
