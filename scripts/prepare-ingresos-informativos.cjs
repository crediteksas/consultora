// Offline SQL preparation only. Real statement inputs/output stay outside the repository.
const {createHash}=require('node:crypto');
const D=require('../creditek/erp/ingresos-plataformas-domain.js');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const sha=value=>createHash('sha256').update(value).digest('hex');
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
const checks=['banco_creditek_movimientos','banco_creditek_cuentas','cobros_deposits','payment_orders'];
const guard="jsonb_build_object("+checks.map(name=>quote(name)+",(select md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by id),'')) from public."+name+' t)').join(',')+')';
function prepare(documents){
 if(!documents.length)throw Error('No hay extractos para importar');
 D.archive(documents);
 for(const d of documents)if(sha(canonical(d.abonos))!==d.contenido_sha256)throw Error('Huella del contenido no coincide');
 const values=documents.map(d=>'('+[d.cuenta_referencia,d.mes,d.archivo,d.archivo_sha256,d.contenido_sha256].map(quote).join(',')+','+d.cantidad+','+quote(canonical(d.abonos))+'::jsonb)').join(',\n');
 // Stored keys are unique per account/month. Repeating the exact input is a no-op;
 // a changed source or payload aborts the entire transaction, including prior rows.
 const sql=`begin;
set local standard_conforming_strings=on;
set local lock_timeout='5s';
set local statement_timeout='30s';
lock table public.ingresos_plataformas_extractos in share row exclusive mode;
create temporary table ingresos_carga on commit drop as select cuenta_referencia,mes,archivo,archivo_sha256,contenido_sha256,cantidad,abonos from public.ingresos_plataformas_extractos with no data;
insert into ingresos_carga values ${values};
do $ingresos_guard$
declare before_guard jsonb; after_guard jsonb;
begin
 if exists(select 1 from pg_trigger where tgrelid='public.ingresos_plataformas_extractos'::regclass and not tgisinternal) then raise exception 'Archivo informativo tiene disparadores no revisados'; end if;
 if exists(select 1 from pg_constraint where contype='f' and (conrelid='public.ingresos_plataformas_extractos'::regclass or confrelid='public.ingresos_plataformas_extractos'::regclass)) then raise exception 'Archivo informativo tiene dependencias no revisadas'; end if;
 if exists(select 1 from ingresos_carga n join public.ingresos_plataformas_extractos p on n.cuenta_referencia<>p.cuenta_referencia) then
   raise exception 'Cuenta distinta del archivo documental existente';
 end if;
 before_guard := ${guard};
 if exists(select 1 from ingresos_carga n join public.ingresos_plataformas_extractos p using(cuenta_referencia,mes)
   where row(p.archivo,p.archivo_sha256,p.contenido_sha256,p.cantidad,p.abonos) is distinct from row(n.archivo,n.archivo_sha256,n.contenido_sha256,n.cantidad,n.abonos)) then raise exception 'El mes ya existe con evidencia distinta; revisar sin sobrescribir'; end if;
 insert into public.ingresos_plataformas_extractos(cuenta_referencia,mes,archivo,archivo_sha256,contenido_sha256,cantidad,abonos)
 select cuenta_referencia,mes,archivo,archivo_sha256,contenido_sha256,cantidad,abonos from ingresos_carga
 on conflict(cuenta_referencia,mes) do nothing;
 if exists(select 1 from ingresos_carga n left join public.ingresos_plataformas_extractos p using(cuenta_referencia,mes) where p.id is null) then raise exception 'Carga documental incompleta'; end if;
 after_guard := ${guard};
 if before_guard is distinct from after_guard then raise exception 'Un registro operativo cambió; se revierte la carga informativa'; end if;
end $ingresos_guard$;
commit;
`;
 return {sql,months:documents.length,rows:documents.reduce((s,d)=>s+d.cantidad,0)};
}
module.exports={prepare,canonical,sha};
if(require.main===module){
 const fs=require('node:fs'),path=require('node:path');
 const [input,output]=process.argv.slice(2),root=path.resolve(__dirname,'..');
 if(!input||!output)throw Error('Uso: node scripts/prepare-ingresos-informativos.cjs entrada.json salida.sql');
 for(const p of [input,output]){const dir=fs.realpathSync(path.dirname(path.resolve(p)));if(dir===root||dir.startsWith(root+path.sep))throw Error('Los datos reales y el SQL de carga deben permanecer fuera del repositorio');}
 const result=prepare(JSON.parse(fs.readFileSync(input,'utf8')));
 // Refuse a preexisting output, including symlinks. SQL is never executed here.
 fs.writeFileSync(output,result.sql,{mode:0o600,flag:'wx'});
 console.log(JSON.stringify({prepared:true,months:result.months,rows:result.rows,executed:false}));
}
