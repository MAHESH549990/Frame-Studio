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
setup().catch(e=>{console.error(e.message);process.exitCode=1});
