const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),fs=require('fs'),sharp=require('sharp');
const {spawn}=require('child_process');
const dir=fs.mkdtempSync(require('path').join(require('os').tmpdir(),'studio-test-'));
const server=spawn(process.execPath,['server.js'],{env:{...process.env,DATA_DIR:dir,PORT:'3197',NODE_ENV:'development',ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'test-only-secret'},windowsHide:true});
server.stderr.pipe(process.stderr);
(async()=>{
 await new Promise(resolve=>server.stdout.once('data',resolve));
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:1366,height:900}});
 p.setDefaultTimeout(9500);
 p.on('pageerror',console.error);
 const origin='http://127.0.0.1:3197';
 await p.goto(origin);
 async function login(name){
 await p.fill('#username',name);await p.fill('#password','test-only-secret');await p.click('#loginForm button');
 await p.waitForSelector('#loginOverlay',{state:'hidden'});
 }
 const fit=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await p.setViewportSize({width:320,height:568});
 await fit();
 await login('admin');
 await p.setViewportSize({width:1366,height:900});
 await p.click('#openLibrary');
 await p.fill('[placeholder="Image label"]','Weekend poster');
 await p.setInputFiles('input[type=file]',{name:'poster.png',mimeType:'image/png',buffer:await sharp('public/sample.svg').png().toBuffer()});
 await p.click('#drawerContent form button');
 await p.waitForSelector('#overlay',{state:'hidden'});
 await p.getByRole('button',{name:'SUMMER MARKET'}).click();
 await p.keyboard.insertText('WINTER MARKET');
 await p.click('#apply');
 await p.getByText('Saved a new version.',{exact:false}).waitFor();
 await p.getByRole('button',{name:'WINTER MARKET'}).waitFor();
 fs.mkdirSync('data',{recursive:true});await p.screenshot({path:'data/dashboard.png',fullPage:true});
 await p.click('#originalTab');await p.getByRole('button',{name:'SUMMER MARKET'}).waitFor();
 await p.click('#currentTab');
 await p.fill('#prompt','Change WINTER MARKET to SPRING MARKET');
 await p.click('#apply');
 await p.getByRole('button',{name:'SPRING MARKET'}).waitFor();
 await p.click('#navHistory');
 await p.waitForSelector('#pair img');
 assert.equal(await p.locator('#pair img').count(),2);
 assert.match(await p.innerText('#timeline'),/SUMMER MARKET → WINTER MARKET/);
 assert.match(await p.innerText('#changes'),/WINTER MARKET to SPRING MARKET/);
 assert.match(await p.locator('#pair img').first().getAttribute('src'),/images\/2\//);
 await p.click('#compareParent');
 assert.match(await p.locator('#pair img').first().getAttribute('src'),/images\/3\//);
 await p.waitForFunction(()=>Array.from(document.querySelectorAll('#pair img')).every(i=>i.naturalWidth));
 await p.screenshot({path:'data/history.png',fullPage:true});
 await p.locator('#timeline button').nth(1).click();
 await p.waitForURL('**/#history/3');
 await p.reload();
 await p.waitForSelector('#changes ins');
 assert.equal(await p.innerText('#changes ins'),'WINTER MARKET');
 await p.setViewportSize({width:390,height:844});
 await fit();
 await p.screenshot({path:'data/history-phone.png',fullPage:true});
 await p.click('#menuToggle');await p.click('#navEdit');
 await p.waitForSelector('#dashboard');
 await p.click('#expand');await p.waitForSelector('#zoom[open]');
 await p.click('#zoom button');
 await p.click('#detected summary');await p.waitForSelector('#phrases button');
 await p.click('#detected summary');
 await p.evaluate(()=>scrollTo(0,0));
 await p.screenshot({path:'data/phone.png',fullPage:true});
 await p.click('#menuToggle');await p.waitForSelector('#mobileNav[open]');
 await p.click('#navLibrary');await p.waitForSelector('#overlay[open]');
 await p.waitForFunction(()=>!document.querySelector('#overlay').getAnimations({subtree:true}).length);
 await p.screenshot({path:'data/library-phone.png'});
 await p.keyboard.press('Escape');
 await p.click('#menuToggle');await p.click('#navUsers');await p.click('#closeDrawer');
 for(const [width,height] of [[320,568],[360,800],[430,932],[740,360],[768,1024],[820,1180],[1024,768],[1280,720]]){
   await p.setViewportSize({width,height});
   await fit();
   if(width<=800)await p.click('#menuToggle');
   await p.click('#navHistory');await p.waitForSelector('#historyPage');
   await fit();
   await p.click('#returnEditor');await p.waitForSelector('#dashboard');
 }
 await p.click('#navHistory');await p.waitForSelector('#historyPage');
 await p.setViewportSize({width:1366,height:900});
 await p.click('#returnEditor');
 await p.waitForSelector('#dashboard');
 if(process.env.TEST_PHOTO){
  await p.click('#openLibrary');
  await p.fill('[placeholder="Image label"]','Clothing test');
  await p.setInputFiles('input[type=file]',process.env.TEST_PHOTO);
  await p.click('#drawerContent form button');
  await p.waitForSelector('#overlay',{state:'hidden'});
  if(process.env.TEST_ZONE){
   await p.getByRole('button',{name:'UTM · 43R'}).click();
   assert.equal(await p.inputValue('#prompt'),'UTM to ');
   await p.fill('#prompt','UDM to 45');
   await p.click('#apply');
   await p.getByRole('button',{name:'UTM · 45R'}).waitFor({timeout:20000});
   assert.match(await p.innerText('#notice'),/43R.*45R/);
   console.log('Zone edit and readback passed');
  }
  await p.click('#shirtPrompt');await p.click('#apply');
  await p.waitForSelector('#colorPreview[open]',{timeout:45000});
  await p.click('#cancelColor');
  await p.getByText('No changes saved.').waitFor();
  await p.click('#apply');
  await p.waitForSelector('#colorPreview[open]',{timeout:45000});
  await p.click('#saveColor');
  await p.getByText('Saved a new version.',{exact:false}).waitFor();
  await p.click('#navHistory');await p.waitForSelector('#changes ins');
  assert.equal(await p.innerText('#changes ins'),'blue');
  assert.equal(await p.locator('#timeline button').count(),process.env.TEST_ZONE?3:2);
  await p.click('#returnEditor');
 }
 await p.click('#navUsers');await p.fill('#drawerContent input:first-of-type','client');await p.fill('#drawerContent input[type=password]','test-only-secret');
 await p.click('#drawerContent form button');await p.getByText('Account created.').waitFor();
 await p.click('#closeDrawer');await p.click('#logout');await login('client');
 assert.equal(await p.isVisible('#editForm'),false);
 for(const route of ['edit','images','users']){
 const res=await p.request.post(origin+'/api/'+route,{headers:{origin},data:{}});
 assert.equal(res.status(),403);
 }
 await p.click('#logout');await p.waitForSelector('#loginOverlay');
 assert.equal((await p.request.get(origin+'/api/images')).status(),401);
 console.log('Browser workflow passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.kill());

