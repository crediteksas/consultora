begin;
set local lock_timeout='5s';
select kora_private.cartera_assert_ready();
-- PayJoy liquidation external_id is the device. The numeric order must remain
-- stable and unique across reports, but is not the liquidation key.
do $patch$
declare
 src text:=pg_get_functiondef('kora_private.cartera_cruce_nova(uuid)'::regprocedure);
 prior text:=$a$with rows as (
   select c.cutoff,r a from kora_private.payjoy_independent_cut c cross join lateral jsonb_array_elements(c.observations) r
   where lower(trim(r->>'finance_order'))=x.contrato
  )
  select case when bool_and(coalesce(a->>'sale_date'=d::text and cutoff>=d,false))$a$;
 revised text:=$b$with reports as materialized (
   select c.cutoff,r a,r->>'device' device,r->>'finance_order' ord
   from kora_private.payjoy_independent_cut c cross join lateral jsonb_array_elements(c.observations) r
  ), rows as (select * from reports where device=x.contrato)
  select case when count(distinct ord)=1 and count(ord)=count(*) and min(ord)<>''
   and not exists(select from reports p join rows q using(ord) where p.device is distinct from x.contrato)
   and bool_and(coalesce(a->>'sale_date'=d::text and cutoff>=d,false))$b$;
begin
 if md5(src)<>'141aeef924f78955dfa75f9a659866e0' or position(prior in src)=0 then raise exception 'unexpected_cross'; end if;
 execute replace(src,prior,revised);
end $patch$;
select kora_private.cartera_assert_ready();
commit;
