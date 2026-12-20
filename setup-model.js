const fs=require('node:fs'),crypto=require('node:crypto');
const file='models/clothes.onnx';
const hash='12aee5578c95cd43706062d9a37e7359b320c147c92c437681c730a580716ef4';
const valid=b=>crypto.createHash('sha256').update(b).digest('hex')===hash;
async function setup(){
 if(fs.existsSync(file)&&valid(fs.readFileSync(file)))return;
 const r=await fetch('https://huggingface.co/Xenova/segformer_b2_clothes/resolve/cb6ac44e641faa309f29561c1afe08d87ef52631/onnx/model.onnx');
 if(!r.ok)throw Error('Could not download clothing model: '+r.status);
 const b=Buffer.from(await r.arrayBuffer());
 if(!valid(b))throw Error('Clothing model checksum mismatch.');
 fs.mkdirSync('models',{recursive:true});
 fs.writeFileSync(file,b);
}
async function objectModel(){
 const path='models/object.task';
 const check=b=>crypto.createHash('sha256').update(b).digest('hex')==='38431bc66b883404e8397f74c3579404315b9b52b04a46c6346fe906a7309b03';
 if(fs.existsSync(path)&&check(fs.readFileSync(path)))return;
 const response=await fetch('https://huggingface.co/litert-community/MediaPipe-InteractiveSegmenter-MagicTouch/resolve/61de3ef0dcf18e1ad21636bb206439dff5cf516d/interactive_segmentation.task');
 if(!response.ok)throw Error('Object model download failed: '+response.status);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(!check(bytes))throw Error('Object model checksum mismatch');
 fs.writeFileSync(path,bytes);
}
setup().then(objectModel).catch(e=>{console.error(e.message);process.exitCode=1});
