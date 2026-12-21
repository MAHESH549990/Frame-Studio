const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const sharp=require('sharp');
const {parsePrompt,editImage,closeOcr}=require('./editor');
const lines=[[{text:'SUMMER',x:10,y:10,w:50,h:20},{text:'MARKET',x:65,y:10,w:60,h:20}]];
test('parses quoted and unquoted text changes',()=>{
  assert.equal(parsePrompt('Change “SUMMER MARKET” to “AUTUMN MARKET”',lines).to,'AUTUMN MARKET');
  assert.equal(parsePrompt('Replace SUMMER with WINTER',lines).from,'SUMMER');
});
test('rejects missing and ambiguous text',()=>{
  assert.throws(()=>parsePrompt('Change MISSING to NEW',lines),/not found/);
  assert.throws(()=>parsePrompt('Change SUMMER to WINTER',[...lines,...lines]),/more than once/);
});
test('edits a poster while preserving pixels outside the text region',async()=>{
  const base=await sharp('public/sample.svg').png().toBuffer();
  const result=await editImage(base,'Change SUMMER MARKET to AUTUMN MARKET');
  const a=await sharp(base).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const b=await sharp(result.buffer).ensureAlpha().raw().toBuffer();
  const {x,y,width,height}=result.box;
  let changed=0;
  for(let yy=0;yy<a.info.height;yy++)for(let xx=0;xx<a.info.width;xx++){
    const k=(yy*a.info.width+xx)*4;
    for(let c=0;c<4;c++)if(a.data[k+c]!==b[k+c]){
      if(xx<x||xx>=x+width||yy<y||yy>=y+height)throw Error('Pixel changed outside text region');
      changed++;
    }
  }
  assert.ok(changed>0);
});
after(closeOcr);
test('combined date, site and time commands preserve punctuation and reject missing fields',async()=>{
 const word=(text,x,y,w)=>({text,x,y,w,h:20});
 const rows=[[word('Date:',2,40,45),word('25/06/2026,',60,40,130),word('17:34:00',205,40,95)],
   [word('Site:',2,10,45),word('FALAMADA',60,10,110)]];
 const base=await sharp(Buffer.from('<svg width="320" height="80" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="80" fill="white"/><g font-size="20"><text x="60" y="28">FALAMADA</text><text x="60" y="58">25/06/2026,</text><text x="205" y="58">17:34:00</text></g></svg>')).png().toBuffer();
 const result=await editImage(base,'date ko 26/06/2026 kar do aur address ko Jaipur kar do, time to 18:45:00',rows);
 assert.equal(result.to,'26/06/2026 · Jaipur · 18:45:00');
 assert.equal(result.boxes.length,3);
 await assert.rejects(editImage(base,'date to 26/06/2026\nMissing to abc',rows),/Missing.*No changes saved/);
 assert.deepEqual(require('./instructions')('डेट 26/06/2026 कर दो और पता जयपुर कर दो',[]),['Date to 26/06/2026','Address to जयपुर']);
});
test('targets a date inside a Time line without changing the clock',()=>{
 const row=[[{text:'Time:'},{text:'07-26-2024'},{text:'17:33'}]];
 for(const p of ['Change the date to 07-27-2024','date ko 07-27-2024 kar do','तारीख 07-27-2024 कर दो']){
   assert.deepEqual(parsePrompt(p,row),{from:'07-26-2024',to:'07-27-2024',words:[row[0][1]]});
 }
 assert.equal(parsePrompt('Set time to 19:30',row).from,'17:33');
 assert.throws(()=>parsePrompt('Change date to 02-30-2024',row),/valid/);
 assert.throws(()=>parsePrompt('Change date to 07-27-2024',row.concat(row)),/Several/);
});
test('Hinglish, capitalization and quoted punctuation',()=>{
  assert.equal(parsePrompt('SUMMER ko WINTER kar do',lines).to,'WINTER');
  assert.equal(parsePrompt('Change SUMMER to Summer',lines).to,'Summer');
  assert.equal(parsePrompt('Replace "SUMMER" with "WINTER!"',lines).to,'WINTER!');
});
const {clothingRequest}=require('./clothes');
test('selects stored values from labels without the old text',()=>{
 const fields=[['UTM:','43R'],['Site','Name:','West','Gate'],['Accuracy:','1.2m'],['Note:','Site','A']].map(row=>row.map(text=>({text})));
 for(const p of ['UDM to 45','UTM ko 45 kar do','Change the UTM zone to 45','UTM: 45']){
   assert.deepEqual(parsePrompt(p,fields),{from:'43R',to:'45R',words:[fields[0][1]]});
 }
 assert.equal(parsePrompt('UTM to 44S',fields).to,'44S');
 assert.equal(parsePrompt('Accuracy to 2',fields).to,'2m');
 assert.equal(parsePrompt('Site name to East Wing',fields).from,'West Gate');
 assert.equal(parsePrompt('Note ko Site B kar do',fields).to,'Site B');
 assert.equal(parsePrompt('title to Spring',lines).from,'SUMMER MARKET');
 assert.throws(()=>parsePrompt('UDM to 65',fields),/zone/);
 assert.throws(()=>parsePrompt('Site Name to East',fields.concat(fields)),/Several/);
});
test('clothing commands use the selected category and color',()=>{
 assert.deepEqual(clothingRequest("Change the person's t-shirt color to blue").rgb,[33,101,219]);
 assert.equal(clothingRequest('pantS ko laal kar do').target,6);
 assert.equal(clothingRequest('shirt ka color neela kar do').color,'blue');
 assert.equal(clothingRequest('Change “RED SHIRT” to “NEW”'),null);
 assert.equal(clothingRequest('change date to 07-26-2024'),null);
 assert.throws(()=>clothingRequest('make shirt and jeans green'));
});
test('matches thin, regular and bold dates independently',async()=>{
  const weights=[];
  for(const [weight,stroke] of [['normal',1.6],['normal',0],['bold',0]]){
    const svg='<svg width="400" height="90" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="90" fill="white"/><text x="10" y="65" font-family="Arial" font-size="48" font-weight="'+weight+'" stroke="white" stroke-width="'+stroke+'">12/21/2026</text></svg>';
    const base=await sharp(Buffer.from(svg)).png().toBuffer();
    const {info}=await sharp(base).trim({background:'white',threshold:10}).png().toBuffer({resolveWithObject:true});
    const lines=[[{text:'12/21/2026',x:-info.trimOffsetLeft,y:-info.trimOffsetTop,w:info.width,h:info.height}]];
    const result=await editImage(base,'Date to 21/12/2026',lines);
    const ink=async b=>(await sharp(b).greyscale().raw().toBuffer()).reduce((sum,p)=>sum+255-p,0);
    const expected=await ink(base),actual=await ink(result.buffer);
    assert.ok(Math.abs(actual/expected-1)<.14,'ink ratio '+actual/expected);
    weights.push(actual);
  }
  assert.ok(weights[0]<weights[1] && weights[1]<weights[2]);
});

test('deep scan recovers faint captions and small numbers alongside a clear date',async()=>{
 const {recognize}=require('./editor');
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460"><rect width="100%" height="100%" fill="white"/><g font-family="Arial"><text x="18" y="52" font-size="32">Date: 07-26-2024</text><text x="420" y="200" font-size="10" fill="#aaa">RIVER BRIDGE</text><text x="15" y="427" font-size="15" fill="#555">Site: West Gate</text><text x="560" y="422" font-size="12" fill="#555">Zone 45</text></g></svg>';
 const image=await sharp(Buffer.from(svg)).png().toBuffer();
 const rows=await recognize(image,true);
 const text=rows.map(row=>row.map(w=>w.text).join(' '));
 assert.ok(text.includes('RIVER BRIDGE'),JSON.stringify(text));
 assert.ok(text.includes('Zone 45'),JSON.stringify(text));
 assert.equal(text.filter(line=>line.includes('07-26-2024')).length,1);
 assert.equal(parsePrompt('Site to East Gate',rows).from,'West Gate');
 assert.equal(parsePrompt('Change RIVER BRIDGE to FOREST',rows).words.length,2);
});
test('scan merges missing words without deduplicating repeated text elsewhere',()=>{
 const {mergeScan}=require('./editor');
 const w=(text,x,y=10)=>({text,x,y,w:40,h:12,confidence:92});
 const rows=[[w('one',1),w('three',100)]];
 mergeScan(rows,[[w('one',2),w('two',50),w('three',99)],[w('one',1,50)]]);
 assert.deepEqual(rows.map(r=>r.map(w=>w.text)),[['one','two','three'],['one']]);
});
test('object prompt colors, Hindi names, and quoted text isolation',()=>{
 const {objectRequest}=require('./clothes');
 assert.equal(objectRequest('Make the car red').hex,'#dc3039');
 assert.equal(objectRequest('shirt ka color laal kar do').hex,'#dc3039');
 assert.equal(objectRequest('Change pants to #334455').hex,'#334455');
 assert.equal(objectRequest('Change “MARKET” to “BLUE”'),null);
 assert.equal(objectRequest('Change blue to red'),null);
 assert.equal(objectRequest('Date to 07-26-2024'),null);
});
test('recolor preserves texture, transparency and every pixel outside the mask',async()=>{
 const {recolorObject}=require('./clothes');
 const pixels=Buffer.from([20,30,50,255,100,100,100,255,170,170,170,200,220,220,220,255,40,50,60,0]);
 const png=await sharp(pixels,{raw:{width:5,height:1,channels:4}}).png().toBuffer();
 const result=await recolorObject(png,Buffer.from([0,255,255,255,255]),5,1,'#2870df');
 const out=await sharp(result.buffer).raw().toBuffer();
 assert.deepEqual(out.subarray(0,4),pixels.subarray(0,4));
 assert.deepEqual(out.subarray(16),pixels.subarray(16));
 assert.deepEqual([...out.subarray(8,12)],[40,112,223,200]);
 assert.ok(out[6]<out[10]&&out[10]<out[14]);
 await assert.rejects(recolorObject(png,Buffer.alloc(5),5,1,'#2870df'),/Select an area/);
 await assert.rejects(recolorObject(png,Buffer.alloc(4),5,1,'#2870df'),/Invalid/);
});

test('disagreeing OCR passes require review before editing',async()=>{
 const {mergeScan}=require('./editor');
 const a={text:'MARKET',x:10,y:10,w:90,h:20,confidence:80};
 const b={...a,text:'MARKE7',confidence:91};
 const rows=mergeScan([[a]],[[b]]);
 assert.equal(rows[0][0].uncertain,true);
 assert.deepEqual(rows[0][0].alternatives,['MARKET','MARKE7']);
 const image=await sharp({create:{width:160,height:50,channels:3,background:'white'}}).png().toBuffer();
 await assert.rejects(editImage(image,'Change MARKE7 to SUMMER',rows),/uncertain/);
});
