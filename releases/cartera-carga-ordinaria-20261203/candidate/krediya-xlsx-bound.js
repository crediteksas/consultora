(function(root){
'use strict';
// Bounded ZIP preflight. It is defense in depth, not a substitute for a
// separate process with OS-enforced memory and CPU limits.
const F=typeof module!=='undefined'&&module.exports?require('./vendor/fflate/fflate-0.8.2.min.js'):root.fflate;
const invalid=()=>Error('El archivo no es un XLSX válido o supera el límite de lectura.');
function inspectArchive(bytes,payjoy){
 const totalLimit=(payjoy?68:20)*1024*1024;
 if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>5*1024*1024||!F?.Unzip)throw invalid();
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=i=>{if(i<0||i+2>bytes.length)throw invalid();return v.getUint16(i,true);},u32=i=>{if(i<0||i+4>bytes.length)throw invalid();return v.getUint32(i,true);};
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){end=i;break;}if(end<0||u16(end+4)!==0||u16(end+6)!==0||u16(end+8)!==u16(end+10))throw invalid();
 const count=u16(end+10),size=u32(end+12),offset=u32(end+16);if(!count||count>64||offset+size!==end)throw invalid();
 const dec=new TextDecoder('utf-8',{fatal:true}),entries=new Map(),segments=[];let p=offset,declared=0;
 for(let i=0;i<count;i++){
  if(u32(p)!==0x02014b50||p+46>end)throw invalid();const flags=u16(p+8),method=u16(p+10),compressed=u32(p+20),expanded=u32(p+24),nl=u16(p+28),extra=u16(p+30),comment=u16(p+32),disk=u16(p+34),local=u32(p+42),next=p+46+nl+extra+comment;
  if(flags&1||![0,8].includes(method)||disk!==0||compressed===0xffffffff||expanded===0xffffffff||local===0xffffffff||!nl||next>end)throw invalid();
  let name;try{name=dec.decode(bytes.subarray(p+46,p+46+nl));}catch{throw invalid();}if(!/^[A-Za-z0-9_\[\]./\-]+$/.test(name)||name.startsWith('/')||name.split('/').some(x=>x==='..'||x==='')||entries.has(name))throw invalid();
  if(expanded>(payjoy&&name==='xl/worksheets/sheet1.xml'?64:10)*1024*1024)throw invalid();
  if(u32(local)!==0x04034b50||local+30>offset||u16(local+6)!==flags||u16(local+8)!==method)throw invalid();const lnl=u16(local+26),lextra=u16(local+28),start=local+30+lnl+lextra,finish=start+compressed;if(finish>offset||lnl!==nl)throw invalid();
  for(let j=0;j<nl;j++)if(bytes[local+30+j]!==bytes[p+46+j])throw invalid();
  if(!(flags&8)&&(u32(local+18)!==compressed||u32(local+22)!==expanded))throw invalid();
  declared+=expanded;if(declared>totalLimit)throw invalid();entries.set(name,{expanded,completed:false});segments.push([local,finish]);p=next;
 }
 if(p!==end||!entries.has('[Content_Types].xml')||!entries.has('xl/workbook.xml'))throw invalid();segments.sort((a,b)=>a[0]-b[0]);if(segments[0][0]!==0||segments.some((x,i)=>i>0&&x[0]<segments[i-1][1]))throw invalid();
 let total=0,found=0;const unzip=new F.Unzip(file=>{const record=entries.get(file.name);if(!record||record.started||![0,8].includes(file.compression))throw invalid();record.started=true;record.actual=0;found++;file.ondata=(err,data,final)=>{if(err)throw invalid();record.actual+=data.length;total+=data.length;if(record.actual>record.expanded||total>totalLimit)throw invalid();if(final){record.completed=true;if(record.actual!==record.expanded)throw invalid();}};file.start();});unzip.register(F.UnzipInflate);
 try{for(let i=0;i<bytes.length;i+=4096)unzip.push(bytes.subarray(i,Math.min(bytes.length,i+4096)),i+4096>=bytes.length);}catch{throw invalid();}
 if(found!==entries.size||total!==declared||[...entries.values()].some(x=>!x.completed))throw invalid();return {files:found,expandedBytes:total};
}
const api={inspect:bytes=>inspectArchive(bytes,false),inspectPayjoy:bytes=>inspectArchive(bytes,true)};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraKrediyaXlsxBound=api;
})(typeof window!=='undefined'?window:globalThis);
