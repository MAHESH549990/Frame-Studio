const test=require('node:test');
const assert=require('node:assert/strict');
const sharp=require('sharp');
const {clearLines,panelRows,inspectText}=require('./inspect-text');
const {closeOcr}=require('./editor');
const row=(text,y=0,confidence=90,x=8)=>[{text,x,y,h:20,confidence}];

test('Inspect drops isolated scenery hits and low confidence words',()=>{
 const noise=[row('uyol',1,46),row('Or'),row('कन्या',2,45),row('“',3,95)];
 assert.deepEqual(clearLines(noise),[]);
 assert.deepEqual(panelRows([[...noise,row('UTM: 43R')]]),[]);
 assert.deepEqual(clearLines([row('SUMMER MARKET'),...noise]),[row('SUMMER MARKET')]);
});
test('Inspect orders aligned fields and keeps a single reading per field across passes',()=>{
 const first=[row('Time: 06-25-2026 16.31',120),row('UTM: 43R',5),
   row('476889mE 2851679mN',32),row('Note: field survey',155),
   row('Accuracy: 1.1 m',92),row('Elevation: 393.4549 m',60),row('Site: noise',5,95,330)];
 assert.deepEqual(panelRows([first,[row('Time: 06-25-2026 JUNK',120),row('Note: field',155,60)]]),
   ['UTM: 43R','476889mE 2851679mN','Elevation: 393.4549 m','Accuracy: 1.1 m',
    'Time: 06-25-2026 16:31','Note: field survey']);
});
test('Inspect reads real pixels in a right-hand panel and keeps normal poster headings',async t=>{
 t.after(closeOcr);
 const lines=['Client: North','Project: Water','Activity: Sampling','Site: Lake View'];
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#707b64"/><rect x="840" y="620" width="350" height="170" fill="#27282d"/>'+
   lines.map((line,i)=>'<text x="855" y="'+(660+i*36)+'" font-family="Arial" font-size="26" fill="white">'+line+'</text>').join('')+'</svg>';
 const input=await sharp(Buffer.from(svg)).png().toBuffer();
 assert.deepEqual(await inspectText(input),lines);
 assert.ok((await inspectText(await sharp('public/sample.svg').png().toBuffer())).includes('SUMMER MARKET'));
});
