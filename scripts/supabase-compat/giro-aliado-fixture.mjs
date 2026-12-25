// Datos de prueba exclusivos de PostgreSQL efímero.
export const id = n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const po = n=>'PO-'+id(n);
export const actor = id(1);
export const scalar = async (db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
export const issue = (db,items,key=80,schema='public')=>scalar(db,
  'select '+schema+'.payment_dispatch_create($1,$2::jsonb)',[id(key),JSON.stringify(items)]);
export const payment = (db,n)=>scalar(db,'select kora_private.payment_dispatch_snapshot($1)',[po(n)]);
export const group = async (db,ids,marker='ally_transfer',file=70)=>{
  const refs = ids.map(po).sort();
  return Promise.all(ids.map(async n=>({...await payment(db,n),[marker]:{file_id:id(file),refs}})));
};
export async function example(db) {
  await db.exec(`
    insert into public.perfiles(id,nombre,rol) values('${actor}','Revisor ficticio','auditoria');
    insert into public.liquidations
      select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'aprobada','krediya','2026-12-20',now(),now()
      from generate_series(10,13) n;
    insert into public.liquidation_imported_files values
      ('${id(70)}','${id(10)}','2026-12-20'),('${id(71)}','${id(13)}','2026-12-20');
    insert into public.liquidation_source_rows
      select case when id='${id(13)}' then '${id(71)}'::uuid else '${id(70)}'::uuid end,id from public.liquidations;
    insert into public.liquidation_source_rows values ('${id(70)}','${id(10)}');
    insert into public.payment_orders(id,liquidation_id,beneficiary_id,bank_account_id,
      payment_kind,platform_snapshot,cutoff_snapshot,estado,valor,bank_snapshot,authorized_by,authorized_at)
    select x.id,l.id,'${id(6)}','${id(7)}',x.kind,l.plataforma,l.fecha_corte,'programado',x.valor,
      '{"bank":"Banco ficticio","account_type":"ahorros","account_number":"00000000","holder":"Titular prueba","holder_identification":"12345678"}','${actor}',now()
    from public.liquidations l join (values
       ('${id(20)}'::uuid,'${id(10)}'::uuid,422500,'aliado'),
       ('${id(21)}'::uuid,'${id(11)}'::uuid,419023,'aliado'),
       ('${id(22)}'::uuid,'${id(13)}'::uuid,75000,'aliado'),
       ('${id(23)}'::uuid,'${id(10)}'::uuid,50000,'ejecutivo'),
       ('${id(24)}'::uuid,'${id(11)}'::uuid,10000,'ejecutivo')
    ) as x(id,lot,valor,kind) on x.lot=l.id;
    set test.actor='${actor}';
    set test.profile='revisor';
  `);
}
export const state = db=>scalar(db,'select jsonb_build_object('+[
  'payment_orders','liquidations','payment_dispatches','payment_dispatch_items','audit_log'
].map(t=>`'${t}',(select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)),'[]') from public.${t} r)`).join(',')+')');
