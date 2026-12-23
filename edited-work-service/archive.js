const Excel = require('exceljs');
const {Readable} = require('node:stream');
const {ZipFile} = require('yazl');

const fields = ['RECORD_ID','BLOCK','SITE','ACTIVITY','ORIGINAL_RECORDED_TIME','TARGET_DATETIME','CONVERSION_STATUS','METHOD_USED','ERROR_DETAILS','ZIP_OUTPUT_PATH'];
async function readAudit(file) {
  const audit = new Map();
  if (!file) return audit;
  const book = new Excel.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.getWorksheet('Audit_Report');
  if (!sheet || fields.some((name,i)=>sheet.getRow(1).getCell(i+1).text !== name))
    throw Error('Unexpected Audit_Report headers');
  sheet.eachRow((row,n)=>{
    if(n===1) return;
    const values=fields.map((_,i)=>row.getCell(i+1).text);
    if(!values[0] || audit.has(values[0])) throw Error('Missing or duplicate audit ID at row '+n);
    audit.set(values[0],values);
  });
  return audit;
}
function clean(value) {
  const name=Array.from(String(value).normalize().replace(/[^\p{L}\p{M}\p{N} ._-]/gu,'_')).slice(0,45).join('').replace(/^[. ]+|[. ]+$/g,'');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)?'_'+name:name||'Unknown';
}
async function sendArchive(res,rows,audit,loadImage) {
  const book=new Excel.Workbook();
  const sheet=book.addWorksheet('Photo register',{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=[...fields,'UPLOAD_NAME','AUDIT_MATCH'].map((header,i)=>({
    header,width:[16,22,44,28,30,26,25,22,46,78,34,20][i]
  }));
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
  sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF254C88'}};
  sheet.autoFilter='A1:L1';
  const used=new Set();
  const entries=rows.map(row=>{
    const {block,site,activity,record_id:id,filename}=row;
    const folder=['Photos',clean(block),clean(site),clean(activity)].join('/');
    const stem=clean(filename.replace(/\.[^.]+$/,''));
    let entry=folder+'/'+stem+'.png';
    for(let n=2;used.has(entry.toLowerCase());n++) entry=folder+'/'+stem+'-'+n+'.png';
    used.add(entry.toLowerCase());
    const source=audit.get(id);
    const match=source && [block,site,activity].every((v,i)=>source[i+1].trim().toLowerCase()===v.trim().toLowerCase());
    sheet.addRow([id,block,site,activity,...(match?source.slice(4,9):['','','','','']),entry,filename,
      match?'Matched':source?'Check labels':!id?'No record ID':audit.size?'ID missing':'No audit loaded']);
    return {entry,row};
  });
  const workbook=Buffer.from(await book.xlsx.writeBuffer());
  const zip=new ZipFile();
  res.attachment('Edited-Work.zip');
  zip.on('error',()=>res.destroy());
  zip.outputStream.on('error',()=>res.destroy()).pipe(res);
  zip.addBuffer(workbook,'Excel/Photo-register.xlsx',{compress:false});
  zip.addBuffer(Buffer.from('Edited planning copies. Verify against original records. Target dates are planned. Conversion status is from the source audit.\n'),'Read Me.txt');
  for(const {entry,row} of entries) {
    zip.addReadStreamLazy(entry,{compress:false},done=>{
      if(res.destroyed) return done(Error('Download cancelled'));
      loadImage(row.id).then(bytes=>done(null,Readable.from([bytes])),done);
    });
  }
  zip.end();
}
module.exports={readAudit,sendArchive};
