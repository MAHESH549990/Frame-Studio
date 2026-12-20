module.exports=function instructions(prompt,labels){
 const fields=['address','site','location','date','time','note','activity','project','client','accuracy','latitude','longitude','utm','udm','elevation','तारीख','दिनांक','डेट','समय','टाइम','पता','एड्रेस','साइट','नोट',...labels];
 const chunks=[];
 let start=0,quoted=false;
 for(const m of prompt.matchAll(/["“”]|\r?\n+|[;।]|(?:[,،]\s*(?:(?:and|aur|और)\s+)?|\s+(?:and|aur|और|&)\s+)/gi)){
   if(/^["“”]/.test(m[0])){quoted=!quoted;continue;}
   if(quoted)continue;
   const next=m.index+m[0].length,rest=prompt.slice(next).trim().toLowerCase();
   const field=fields.some(l=>[' ',':','='].some(sep=>rest.startsWith(l.toLowerCase()+sep)));
   if(!/[\n;।]/.test(m[0])&&!field&&!/^(?:please\s+)?(?:change|update|set|replace|edit)\s+/i.test(rest)&&!/^.{1,30}?(?:\s(?:to|ko|को)\s|[:=])/.test(rest.split(/[,;\n]/)[0]))continue;
   chunks.push(prompt.slice(start,m.index));start=next;
 }
 chunks.push(prompt.slice(start));
 return chunks.map(s=>s.trim()).filter(Boolean).map(s=>s
   .replace(/^(?:एड्रेस|पता)(?=\s|:)/,'Address').replace(/^साइट(?=\s|:)/,'Site')
   .replace(/^(?:तारीख|दिनांक|डेट)(?=\s|:)/,'Date').replace(/^(समय|टाइम)(?=\s|:)/,'Time')
   .replace(/^(address|site|date|time|location|activity|project|note|client)\s+(?:change\s+)?(?:kar do|kardo|कर दो|बदल दो)\s+/i,'$1 to ')
   .replace(/^(address|site|date|time|location|activity|project|note|client)\s+(?:(?:ko|को|to)\s+)?(.+?)\s+(?:change\s+)?(?:kar do|kardo|कर दो|बदल दो)[।.!]?$/i,'$1 to $2'));
};
