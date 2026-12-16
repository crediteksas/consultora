(function(root){
'use strict';
const columns={
 payment_orders:'id,liquidation_id,beneficiary_id,valor,estado,fecha_pagada,payment_kind,cuenta:bank_snapshot->>account_number',
 payment_items:'id,payment_order_id,operation_id,valor',
 liquidation_operations:'id,liquidation_id,plataforma,external_id,establishment_name,tipo_establecimiento,pago_neto_beneficiario,reconocida,source_key',
 liquidation_source_rows:'id,liquidation_id,source_key,contrato:original_data->>"estado del contrato",pago:original_data->>"estado del pago"',
 liquidations:'id,fecha_corte,plataforma,estado',
 liquidation_beneficiaries:'id,nombre',
 aliados:'id,nombre_comercial,payment_beneficiary_id',
 aliados_sedes:'id,nombre,aliado_id',
 banco_creditek_cuentas:'id,numero_cuenta',
 banco_creditek_movimientos:'id,fecha,fuente_tabla,fuente_id,monto',
 creditos_historicos_plataforma:'id,plataforma,codigo_credito,fecha_credito,establecimiento,tipo_establecimiento,historico_inicial,pagado_antes_inicio,pago_neto_historico,archivo_origen,rec:datos_origen->reconstrucciones_correo_2026'
};
const txt=v=>String(v??'').trim().toUpperCase();
const digits=v=>String(v??'').replace(/\D/g,'');
const cent=v=>v==null||String(v).trim()===''||!Number.isSafeInteger(Math.round(v*100))?null:Math.round(v*100);
const date=v=>String(v||'').slice(0,10);
const platform=v=>({PAYJOY:'PayJoy',KREDIYA:'KrediYA',ALO:'Aló Credit'}[txt(v)]||txt(v));
const store=n=>txt(n).replace(/^ALIADO DISTRITOYS BARRANQUILLA$/,'DISTRITOYS').replace(/^(DISTRITOYS) BARRANQUILLA$/,'$1').replace(/^(?:A )?(ARTESANIAS EILEEN)(?: ALIADA)?$/,'$1').replace(/^IZZYMOVIL$/,'IZZY MOVIL').replace(/^A MISTER MOBILES$/,'ALIADO MISTER MOBILES');
function group(list,key){
 const out=new Map();
 for(const x of list){const k=key(x);if(!out.has(k))out.set(k,[]);out.get(k).push(x);}
 return out;
}
function cut(h){
 const sale=date(h.fecha_credito);
 if(!sale)return '';
 const names=(h.rec||[]).flatMap(r=>r.fuentes||[]).map(f=>f.archivo).concat(h.archivo_origen);
 const months='ENE FEB MAR ABR MAY JUN JUL AGO SEP OCT NOV DIC'.split(' ');
 for(const name of names){
  const file=txt(name);
  if(!/\bTER\b/.test(file))continue;
  const a=file.match(/(?:AL| Y)\s+(\d{1,2})\s+(?:DE\s+)?([A-Z]{3})/);
  const b=file.match(/\b([A-Z]{3})\s+(\d{1,2})\b/);
  const month=months.indexOf(a?.[2]||b?.[1]);
  if(month<0)continue;
  const day=Number(a?.[1]||b?.[2]),dt=new Date(Date.UTC(+sale.slice(0,4),month,day));
  if(dt.getUTCMonth()!==month)continue;
  if(Math.abs(dt-Date.parse(sale))<=15*86400000)return dt.toISOString().slice(0,10);
 }
 return sale;
}
const nameKey=n=>store(n).normalize('NFD').replace(/[^A-Z0-9]/g,'').replace(/^ALIADO/,'');
function directory(raw,maps){
 const byName=new Map();
 function bind(n,a){
  const key=nameKey(n);
  if(!key||!a)return;
  if(!byName.has(key))byName.set(key,new Set());
  byName.get(key).add(a.payment_beneficiary_id||null);
 }
 for(const a of raw.aliados)bind(a.nombre_comercial,a);
 for(const s of raw.aliados_sedes)bind(s.nombre,maps.aliados.get(s.aliado_id));
 return n=>{
  const ids=byName.get(nameKey(n));
  return ids?.size===1?txt(maps.liquidation_beneficiaries.get([...ids][0])?.nombre):'';
 };
}
function instruction(h){
 const names=new Set();
 for(const r of h.rec||[])for(const s of r.hojas_de_giro_originales||[]){
  let cols;
  for(const row of s.rows||[]){
   const col=label=>Object.keys(row).find(k=>nameKey(row[k])===label);
   const name=col('NOMBREDEAQUIENGIRAMOS'),shop=col('TIENDA'),doc=col('CEDULA');
   if(shop){cols=name&&doc?{name,shop,doc}:null;continue;}
   if(!cols||!nameKey(h.establecimiento)||nameKey(row[cols.shop])!==nameKey(h.establecimiento))continue;
   const n=txt(row[cols.name]);
   if(n&&n!=='YA SE PAGO'&&/^\d{5,15}(\.0)?$/.test(txt(row[cols.doc])))names.add(n);
  }
 }
 return names;
}
function build(raw,from,to,reference){
 const maps={};
 for(const key of Object.keys(columns)){
  const data=raw[key];
  if(!Array.isArray(data))throw Error('Falta fuente '+key);
  maps[key]=new Map(data.map(x=>[x.id,x]));
  if(maps[key].size!==data.length)throw Error('Registros duplicados en '+key);
 }
 const within=d=>d&&d>=from&&d<=to;
 const accounts=new Set(raw.banco_creditek_cuentas.map(x=>digits(x.numero_cuenta)).filter(Boolean));
 const ops=raw.liquidation_operations,opKey=(p,id)=>txt(p)+'|'+txt(id);
 const grouped=group(ops.filter(o=>txt(o.external_id)),o=>opKey(o.plataforma,o.external_id));
 const parts=group(raw.payment_items,x=>x.payment_order_id);
 const movements=group(raw.banco_creditek_movimientos.filter(m=>m.fuente_tabla==='payment_orders'),m=>m.fuente_id);
 const linked=new Set(),seen=new Set(),covered=new Set(),detail=[],bank=[],issues=[],history=[];
 const issue=(p,d,n,k,m)=>issues.push({Plataforma:platform(p),Fecha:d,Comercio:n,Registro:k,Motivo:m});
 function add(n,p,d,f,v,b,k,item,dest,src){
  detail.push({Comercio:store(n)||'Sin comercio',Plataforma:platform(p),Corte:d,'Pago KORA':f||'',Valor:v/100,Beneficiario:b||'Solo comercio',Origen:src,Registro:k,Partida:item,Destino:dest});
 }
 for(const p of raw.payment_orders){
  if(p.payment_kind!=='aliado'||!['pagado','conciliado'].includes(p.estado))continue;
  const lot=maps.liquidations.get(p.liquidation_id),items=parts.get(p.id)||[];
  if(!lot||!items.length)throw Error('Orden sin lote o partidas. Verifica cobertura de la consulta.');
  const f=p.fecha_pagada?new Date(p.fecha_pagada).toLocaleDateString('sv-SE',{timeZone:'America/Bogota'}):'';
  const d=date(lot.fecha_corte)||f;
  const v=cent(p.valor);
  if(v===null||items.some(i=>cent(i.valor)===null)||items.reduce((s,i)=>s+cent(i.valor),0)!==v)throw Error('Los conceptos no cuadran con la orden '+p.id);
  const n=txt(maps.liquidation_beneficiaries.get(p.beneficiary_id)?.nombre);
  const internal=accounts.has(digits(p.cuenta));
  const dest=internal?'Interno':digits(p.cuenta)&&accounts.size?'Externo':'Por clasificar';
  // Include already paid orders with a future cut once, in the month paid.
  const period=d>f&&f&&d.slice(0,7)===f.slice(0,7)?f:d;
  for(const i of items){
   const o=maps.liquidation_operations.get(i.operation_id);
   if(!o||o.tipo_establecimiento!=='aliado')throw Error('Revisar atribución de la orden '+p.id);
   linked.add(o.id);
   if(within(period))add(o.establishment_name,lot.plataforma,d,f,cent(i.valor),n,p.id,i.id,dest,'Orden');
  }
  if(!within(period))continue;
  const ms=movements.get(p.id)||[];
  bank.push({Registro:p.id,Plataforma:platform(lot.plataforma),Destino:n,Valor:v/100,'Movimiento KORA':ms.map(x=>x.id).join(', '),'Fecha banco':ms.map(x=>date(x.fecha)).join(', '),'Importe banco':ms.length===1?Math.abs(Number(ms[0].monto)):null,Estado:!ms.length?'Sin vínculo bancario':ms.length>1?'Varios movimientos':Math.abs(cent(ms[0].monto))===v?'Coincide en KORA':'Diferencia'});
 }
 const historicalStores=new Set(raw.creditos_historicos_plataforma.filter(h=>h.tipo_establecimiento==="aliado"&&h.pagado_antes_inicio&&h.historico_inicial).map(h=>nameKey(h.establecimiento)).filter(Boolean));
 for(const h of raw.creditos_historicos_plataforma){
  if(!h.historico_inicial||!h.pagado_antes_inicio||h.tipo_establecimiento==='propia')continue;
  const key=opKey(h.plataforma,h.codigo_credito),matches=grouped.get(key)||[];
  const n=h.establecimiento;
  if(!h.tipo_establecimiento&&historicalStores.has(nameKey(n))&&cent(h.pago_neto_historico)===null&&!matches.length){
   const day=cut(h);if(within(day))issue(h.plataforma,day,n,h.id,`Pendiente de confirmar · Crédito ${h.codigo_credito||'sin código'} · Sin clasificación ni neto histórico confirmado`);continue;
  }
  if(h.tipo_establecimiento!=='aliado'&&!matches.some(o=>o.tipo_establecimiento==='aliado')&&!ops.some(o=>o.tipo_establecimiento==='aliado'&&store(o.establishment_name)===store(n)&&store(n)))continue;
  for(const o of matches)covered.add(o.id);
  if(matches.some(o=>linked.has(o.id)))continue;
  const lot=maps.liquidations.get(matches[0]?.liquidation_id);
  const d=date(lot?.fecha_corte)||cut(h);
  if(!within(d))continue;
  if(!txt(h.codigo_credito)||matches.length>1){issue(h.plataforma,d,n,h.id,'Vínculo ambiguo');continue;}
  if(seen.has(key))throw Error('Crédito histórico duplicado. Verifica la fuente.');
  seen.add(key);
  const nets=[...new Set((h.rec||[]).flatMap(r=>r.netos_en_fuentes||[]).map(cent).filter(x=>x!==null))];
  const v=cent(matches[0]?.pago_neto_beneficiario)??(nets.length>1?null:nets[0]??cent(h.pago_neto_historico));
  if(!(v>0)){issue(h.plataforma,d,n,h.id,'Neto ausente, contradictorio o no positivo');continue;}
  add(n,h.plataforma,d,'',v,'',h.id,h.id,'Externo','Histórico');
  bank.push({Registro:h.id,Plataforma:platform(h.plataforma),Destino:n,Valor:v/100,Estado:'Histórico declarado. Sin orden vinculada'});
  history.push({Comercio:n,Plataforma:platform(h.plataforma),Corte:d,Valor:v/100,Registro:h.id,Fuente:lot?'Lote':nets.length?'Archivo de liquidación':'Neto histórico'});
 }
 // La fila original manda solo para operaciones sin giro ni histórico.
 const rowKey=x=>JSON.stringify([x.liquidation_id,x.source_key]);
 const sources=group(raw.liquidation_source_rows.filter(x=>x.liquidation_id&&txt(x.source_key)),rowKey);
 for(const o of ops){
  if(o.tipo_establecimiento!=='aliado'||linked.has(o.id)||covered.has(o.id))continue;
  const d=date(maps.liquidations.get(o.liquidation_id)?.fecha_corte);
  if(!within(d))continue;
  let reason='Sin orden pagada ni histórico declarado';
  if(txt(o.plataforma)==='KREDIYA'){
   const rows=sources.get(rowKey(o))||[];
   const row=rows.length===1?rows[0]:null;
   if(txt(row?.contrato)==='ANULADO')continue;
   if(txt(row?.contrato)==='FIRMADO'&&txt(row?.pago)==='PENDIENTE'&&cent(o.pago_neto_beneficiario)===null){
    reason=`Pendiente de liquidar · Crédito ${o.external_id||'sin código'} · Contrato firmado, pago pendiente según KrediYA`;
   }
  }
  issue(o.plataforma,d,o.establishment_name,o.id,reason);
 }
 const byStore=directory(raw,maps);
 for(const x of detail){
  if(x.Origen!=='Histórico'){
   x['Fuente beneficiario']='Orden de pago';
   if(x.Beneficiario==='Solo comercio'){
    x.Beneficiario='Comercio · '+x.Comercio;
    issue(x.Plataforma,x.Corte,x.Comercio,x.Registro,'Orden pagada sin nombre de beneficiario. Verificar ficha original');
   }
   continue;
  }
  const names=instruction(maps.creditos_historicos_plataforma.get(x.Registro));
  if(names.size===1){x.Beneficiario=[...names][0];x['Fuente beneficiario']='Hoja de giro histórica';}
  if(names.size>1)x['Fuente beneficiario']='Varias instrucciones';
 }
 if(reference)enrich(reference,detail,bank);
 for(const x of detail){
  if(x.Origen!=='Histórico'||x.Beneficiario!=='Solo comercio')continue;
  const holder=x['Fuente beneficiario']==='Varias instrucciones'?'':byStore(x.Comercio);
  x.Beneficiario=holder||'Comercio · '+x.Comercio;
  x['Fuente beneficiario']=holder?'Beneficiario del aliado según Gerencia':'Pagado al comercio';
 }
 const sum=arr=>arr.reduce((s,x)=>s+cent(x.Valor),0)/100;
 const summary=([...group(detail,x=>x.Plataforma),['TOTAL',detail]]).map(([Plataforma,a])=>({Plataforma,Externo:sum(a.filter(x=>x.Destino==='Externo')),Interno:sum(a.filter(x=>x.Destino==='Interno')),'Por clasificar':sum(a.filter(x=>x.Destino==='Por clasificar')),Total:sum(a)}));
 const months=[];
 for(let t=new Date(from); t.toISOString().slice(0,7)<=to.slice(0,7);t.setUTCMonth(t.getUTCMonth()+1,1))months.push(t.toISOString().slice(0,7));
 const pivot=k=>[...group(detail,x=>x[k])].map(([n,a])=>({[k]:n,Total:sum(a),...Object.fromEntries(months.map(m=>[m,sum(a.filter(x=>x.Corte.startsWith(m)))]))})).sort((a,b)=>b.Total-a.Total);
 if(sum(detail)!==sum(bank))throw Error('Diferencia entre partidas y órdenes');
 return [['Resumen',summary],['Comercios',pivot('Comercio')],['Beneficiarios',pivot('Beneficiario')],['Detalle',detail],['Banco',bank],['Históricos',history],['Por revisar',issues]];
}
// Local supporting workbook can add labels only. Never replace amounts or certify a transfer.
function enrich(book,detail,bank){
 function index(name,headers,col){
  const ws=book[name],out=new Map();
  if(!ws||headers.some(([i,h])=>ws[6]?.[i-1]!==h))throw Error('Usa el Excel original de liquidaciones. Revisa la hoja '+name);
  ws.forEach((row,i)=>{
   if(i<7)return;
   const k=row[col-1];
   if(!k)return;
   if(typeof k!=='string'||k.length<12||out.has(k))throw Error('Referencia duplicada o inválida en '+name);
   out.set(k,row);
  });
  return out;
 }
 const hist=index('Detalle',[[6,'Neto liquidado'],[7,'Beneficiario'],[10,'Partida']],10);
 const links=index('Banco',[[2,'Orden o crédito'],[5,'Neto KORA'],[7,'Referencia de extracto']],2);
 const text=(row,i)=>typeof row[i-1]==='string'?row[i-1].trim():'';
 function resolver(rows,field,source){
  const counts=group(rows,x=>x[field].slice(0,12));
  return id=>{
   if(source.has(id))return source.get(id);
   const short=id.slice(0,12);
   if(!source.has(short))return;
   if(counts.get(short).length!==1)throw Error('ID corto ambiguo. Usa el ID completo o consulta sin el Excel.');
   return source.get(short);
  };
 }
 const item=resolver(detail,'Partida',hist),order=resolver(bank,'Registro',links);
 for(const x of detail){
  const id=x.Partida,r=item(id);
  if(!r||x.Origen!=='Histórico')continue;
  if(cent(r[5])!==cent(x.Valor)||store(text(r,2))!==x.Comercio||text(r,3)!==x.Plataforma)throw Error('El Excel de apoyo difiere de KORA en '+id);
  if(x.Beneficiario==='Solo comercio'&&text(r,7)&&text(r,7)!=='Solo comercio'){
   x.Beneficiario=text(r,7);x['Fuente beneficiario']='Excel de apoyo';
  }
 }
 for(const x of bank){
  const id=x.Registro,r=order(id);
  if(!r)continue;
  if(cent(r[4])!==cent(x.Valor)||text(r,3)!==x.Plataforma)throw Error('El cruce aportado difiere de KORA en '+id);
  x['Cruce en Excel']=text(r,6);
  x['Referencias de extracto']=text(r,7);
  x['Fechas del extracto']=text(r,8);
  x['Caso']=text(r,9);
 }
}
const api={build,columns};
if(typeof module!=='undefined')module.exports=api;else root.KoraLiquidado=api;
})(globalThis);
