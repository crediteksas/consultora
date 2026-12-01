begin;
select pg_catalog.set_config('kora.reviewed_cartera_catalog','35f294ebb4a373b51652394328a230cf8069eec40fc68b492ab28dd6f3469984',true);

do $readiness_preflight$
declare reviewed text:=nullif(current_setting('kora.reviewed_cartera_catalog',true),'');
begin
 if reviewed is null or reviewed !~ '^[0-9a-f]{64}$'
 or kora_private.cartera_catalog_fingerprint() is distinct from reviewed then
  raise exception 'cartera_reviewed_catalog_required';
 end if;
 if not exists(select 1 from kora_private.cartera_contract where singleton and not enabled for update) then
  raise exception 'cartera_contract_must_be_disabled';
 end if;
 if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
     where oid='kora_private.cartera_assert_ready()'::regprocedure) is distinct from '9f6be8503be22a86410cb72ddae52458'
 or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) is distinct from '9bed256af7305c4752bdde1a865bcb6e' then
  raise exception 'cartera_guard_reference_preflight_failed';
 end if;
end $readiness_preflight$;
create or replace function kora_private.cartera_assert_ready() returns void language plpgsql security definer set search_path='' as $$
declare actual text[];expected text[]:=array['abonos','abonos_clientes_b2b_destino','addi_liquidaciones','ajustes_auditoria_cartera_b2b','ajustes_gerencia_solicitudes','ajustes_inventario','aliados','aliados_cierres_utilidad','aliados_cruces_recuperacion','aliados_documentos','aliados_domain_events','aliados_estado_historial','aliados_gastos_operativos','aliados_metas_plataforma','aliados_operadores','aliados_plataformas','aliados_recuperaciones','aliados_reversiones','aliados_sedes','aplicaciones_abono_cliente_b2b_proveedor','aplicaciones_consignacion_proveedor','audit_log','b2b_aura_memoria','b2b_catalogo_borradores','b2b_catalogo_reglas','b2b_certificados_cliente','b2b_cierre_pedidos','b2b_cierres','b2b_facturas_emitidas','b2b_listas_precios','b2b_ofertas','b2b_pedido_avisos','b2b_pedido_fuente','b2b_presupuestos','b2b_referencias_catalogo','b2b_retenciones_cliente','banco_creditek_aplicaciones_proveedor','banco_creditek_cuentas','banco_creditek_movimientos','banco_creditek_pagos_proveedor','beneficiary_bank_accounts','caja_arqueo_intentos','caja_ciclo_config','caja_cortes','caja_diaria','captadores','cartera_retail_retiros_auditoria','categorias_producto','clientes','cobra_krediya_cut_operations','cobra_krediya_cuts','cobra_provision_actions','cobra_provision_authority','cobra_provision_funding_operations','cobra_provision_funding_sources','cobra_provision_fundings','cobros_allocations','cobros_deposits','cobros_events','cobros_expected','comisiones','comprobantes_consignacion','conceptos_gasto','confirmaciones_deuda_tienda','conteos_bloque','conteos_bloque_items','costo_promedio_tienda_historial','credit_collection_events','credit_customer_links','credit_portfolio_obligations','credit_portfolio_operators','credit_portfolio_settings','credit_repayments','creditos','creditos_historicos','creditos_historicos_plataforma','creditos_plataforma_consulta_log','cuenta_corriente','cuentas_cartera','documentos_solicitud','ejecutivos','enlaces_registro','equivalencias_tienda','erp_migration_cuts','facturas_proveedor','festivos_colombia','financial_entries','financial_recurring_templates','gastos','gastos_historial','historico_importado','historico_mensual','importacion_detalle','importaciones_financiera','instrucciones_consignacion','kora_incident_comments','kora_incident_history','kora_incident_notifications','kora_incident_operations','kora_incident_permissions','kora_incident_sequences','kora_incidents','kora_notifications','kora_nova_outbox','kora_nova_platform_renewals','kora_nova_renewal_delivery','kora_nova_reviewers','kora_nova_sources','krediya_bonus_rules','krediya_diferencias','krediya_diferencias_gestiones','krediya_gestiones','krediya_import_reports','krediya_instrucciones','krediya_price_rules','liquidation_adjustments','liquidation_approvals','liquidation_beneficiaries','liquidation_bonuses','liquidation_calculations','liquidation_domain_events','liquidation_imported_files','liquidation_incidents','liquidation_operations','liquidation_platforms','liquidation_source_rows','liquidation_treasury_destinations','liquidations','movimientos','movimientos_caja_tienda','movimientos_cartera','movimientos_tesoreria_central','nova_allied_login_challenges','nova_allied_login_members','nova_allied_login_sessions','nova_authorizations','nova_client_otp_dispatch','nova_client_otp_policy','nova_otp_delivery_receipts','nova_photo_quality_consents','nova_retail_actor_emails','nova_retail_case_events','nova_retail_cases','nova_retail_notifications','nova_retail_photo_events','nova_retail_photo_reviews','nova_retail_reference_deliveries','nova_retail_reference_replacements','nova_retail_reviewers','nova_retail_store_contacts','orden_compra_cambios','orden_compra_items','ordenes_compra','origenes','otp_codigos','pagos_proveedor','payment_destination_corrections','payment_dispatch_items','payment_dispatches','payment_items','payment_orders','pedido_b2b_items','pedidos_b2b','perfiles','periodos','presupuesto_premio_mensual','presupuesto_premios','presupuesto_whatsapp_destinos','presupuesto_whatsapp_envios','presupuestos','producto_foto_historial','productos','proveedores','proveedores_ajustes_detalle','proveedores_ajustes_solicitudes','proveedores_retencion_automatica','referencias','remision_items','remision_margenes','remisiones','reportes_deuda_enviados','reportes_diarios_enviados','retail_b2b_compensations','retenciones_factura_proveedor','saldo_ajustes_auditoria','saldos_iniciales_cartera','sesiones_conteo_cruzado','settlement_policy_versions','solicitudes','stock_cantidad','stock_cantidad_lotes','traslado_items','traslados','treasury_movements','treasury_unit_balances','unidades','utilidades_cierres_negocio','venta_ajustes_administrativos','venta_devoluciones','venta_items','ventas','ventas_autorizaciones'];x record;grants_json jsonb;
begin
 if current_setting('server_version_num')::integer<160000 then raise exception 'cartera_unsupported_server';end if;
 if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) is distinct from '9bed256af7305c4752bdde1a865bcb6e' or md5(pg_catalog.pg_get_functiondef('kora_private.exigir_confirmacion_deuda_api()'::regprocedure))<>'a8aad0e67f70551625e9ede1937b92cd' then raise exception 'cartera_existing_guard_changed';end if;
 select array_agg(c.relname::text order by c.relname) into actual from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p');
 if actual is distinct from expected then raise exception 'cartera_relation_inventory_changed';end if;
 if exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and(not c.relrowsecurity or pg_catalog.pg_get_userbyid(c.relowner)<>pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid='kora_private.cartera_assert_ready()'::regprocedure)))) then raise exception 'cartera_table_protection_changed';end if;
 if (select pg_catalog.pg_get_constraintdef(oid) from pg_catalog.pg_constraint where conrelid='public.perfiles'::regclass and conname='perfiles_rol_check') is distinct from 'CHECK ((rol = ANY (ARRAY[''gerencia''::text, ''auditoria''::text, ''admin_tienda''::text, ''asesor''::text, ''operador_cartera''::text])))' then raise exception 'cartera_role_constraint_changed';end if;
 if not exists(select 1 from pg_catalog.pg_roles where rolname='kora_cartera_operator' and not(rolcanlogin or rolinherit or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)) or has_schema_privilege('kora_cartera_operator','auth','USAGE') or has_schema_privilege('kora_cartera_operator','public','CREATE') or has_schema_privilege('kora_cartera_operator','kora_private','CREATE') then raise exception 'cartera_technical_role_changed';end if;
 if exists(select 1 from pg_catalog.pg_extension where extname='pg_graphql')
 or exists(select 1 from pg_catalog.pg_publication where puballtables or pubname not in ('supabase_realtime','supabase_realtime_messages_publication'))
 or exists(
  select 1 from pg_catalog.pg_publication_tables p
  cross join lateral (select pg_catalog.to_regclass(pg_catalog.format('%I.%I',p.schemaname,p.tablename)) as relation_id) r
  where p.pubname<>'supabase_realtime_messages_publication' or p.schemaname<>'realtime' or r.relation_id is null
   or not coalesce(kora_private.cartera_safe_message_partition(r.relation_id),false)
   or pg_catalog.has_any_column_privilege('kora_cartera_session',r.relation_id,'SELECT')
   or pg_catalog.has_any_column_privilege('kora_cartera_operator',r.relation_id,'SELECT')
 ) then raise exception 'cartera_unreviewed_interface';end if;
 grants_json:=nullif(current_setting('supautils.policy_grants',true),'')::jsonb;
 for x in select c.oid,n.nspname,c.relname,c.relowner,c.relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where(n.nspname='storage' and c.relname in('objects','buckets'))or(n.nspname='realtime' and c.relname='messages') loop
  if not x.relrowsecurity then raise exception 'cartera_managed_rls_disabled';end if;
  if pg_catalog.pg_get_userbyid(x.relowner)<>current_user and not coalesce(grants_json->current_user ? (x.nspname||'.'||x.relname),false) then raise exception 'cartera_provider_policy_permission_missing';end if;
 end loop;
 if(select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where(n.nspname='storage' and c.relname in('objects','buckets'))or(n.nspname='realtime' and c.relname='messages'))<>3 then raise exception 'cartera_managed_relation_missing';end if;
 -- PUBLIC trigger functions cannot be invoked as ordinary functions. They are
 -- fingerprinted too; any other PUBLIC-executable private function is rejected.
 if exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace cross join lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where n.nspname='kora_private' and p.prorettype<>'trigger'::regtype and a.grantee=0 and a.privilege_type='EXECUTE') then raise exception 'cartera_private_public_execute';end if;
 perform kora_private.cartera_assert_coverage();perform kora_private.cartera_assert_dependencies();perform kora_private.cartera_assert_session_surface();
end$$;
select kora_private.cartera_assert_ready();

-- Dedicated KrediYA candidate
-- Source observations only: no joins or writes to stores, operations, liquidations,
-- payments or provisions. Client-supplied hash does not certify file provenance.
-- Match ECMAScript String.trim at both ends, without altering inner spaces.
create function kora_private.cartera_krediya_independent_trim(p text) returns text language sql immutable strict set search_path='' as $$
 select btrim(p,chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(32)||chr(160)||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288)||chr(65279))
$$;
revoke all on function kora_private.cartera_krediya_independent_trim(text) from public,anon,authenticated,service_role;
create table kora_private.cartera_krediya_independent_cut(
 id uuid primary key default gen_random_uuid(), request_id uuid not null unique,
 cohort date not null check(extract(day from cohort)=1), cutoff date not null,
 file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),
 payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
 row_count integer not null check(row_count between 1 and 10000),
 received_at timestamptz not null default clock_timestamp()
);
create table kora_private.cartera_krediya_independent_retired(
 cut_id uuid primary key references kora_private.cartera_krediya_independent_cut(id),
 request_id uuid not null unique,actor_id uuid not null,reason text not null,
 retired_at timestamptz not null default clock_timestamp()
);
create table kora_private.cartera_krediya_independent_row(
 cut_id uuid not null references kora_private.cartera_krediya_independent_cut(id),
 credit text collate "C" not null,
 observation jsonb not null,
 primary key(cut_id,credit)
);
alter table kora_private.cartera_krediya_independent_cut enable row level security;
alter table kora_private.cartera_krediya_independent_cut force row level security;
alter table kora_private.cartera_krediya_independent_row enable row level security;
alter table kora_private.cartera_krediya_independent_row force row level security;
alter table kora_private.cartera_krediya_independent_retired enable row level security;
alter table kora_private.cartera_krediya_independent_retired force row level security;
revoke all on kora_private.cartera_krediya_independent_cut,kora_private.cartera_krediya_independent_row,kora_private.cartera_krediya_independent_retired from public,anon,authenticated,service_role;
create function kora_private.cartera_krediya_independent_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'krediya_cut_immutable';end$$;
revoke all on function kora_private.cartera_krediya_independent_immutable() from public,anon,authenticated,service_role;
create trigger krediya_cut_immutable before update or delete on kora_private.cartera_krediya_independent_cut for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_cut_no_truncate before truncate on kora_private.cartera_krediya_independent_cut for each statement execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_row_immutable before update or delete on kora_private.cartera_krediya_independent_row for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_row_no_truncate before truncate on kora_private.cartera_krediya_independent_row for each statement execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_retired_immutable before update or delete on kora_private.cartera_krediya_independent_retired for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_retired_no_truncate before truncate on kora_private.cartera_krediya_independent_retired for each statement execute function kora_private.cartera_krediya_independent_immutable();

create function kora_private.cartera_krediya_independent_save(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_rows jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r jsonb; c record; fresh uuid; active_count integer;
 credit text; status text; created date; k text; fee bigint; total integer; cycled integer; paid integer; overdue integer; digest text; canonical_rows jsonb;
begin
 if p_request is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_cohort is null or extract(day from p_cohort)<>1 or p_cutoff is null or p_cutoff<p_cohort or p_cutoff>(clock_timestamp() at time zone 'America/Bogota')::date or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'krediya_invalid_request';end if;
 if jsonb_array_length(p_rows) not between 1 and 10000 or octet_length(p_rows::text)>8000000 then raise exception 'krediya_invalid_size';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x group by lower(kora_private.cartera_krediya_independent_trim(x->>'credit')) having count(*)>1) then raise exception 'krediya_duplicate_credit';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r) is distinct from 'object' or (select count(*) from jsonb_object_keys(r))<>12 or not r ?& array['credit','store','created','customer','document','financed_cents','fee_cents','total','cycled','paid','overdue','status'] then raise exception 'krediya_invalid_row';end if;
  foreach k in array array['credit','store','created','customer','document','status'] loop if jsonb_typeof(r->k) is distinct from 'string' then raise exception 'krediya_invalid_text';end if;end loop;
  if kora_private.cartera_krediya_independent_trim(r->>'credit') !~ '^[A-Za-z0-9_-]{3,80}$' then raise exception 'krediya_invalid_identity_or_status';end if;
  credit=lower(kora_private.cartera_krediya_independent_trim(r->>'credit') collate "C");status=r->>'status';
  if credit !~ '^[a-z0-9_-]{3,80}$' or status not in ('signed_approved','cancelled_approved') or r->>'store' ~ '[[:cntrl:]]' or r->>'customer' ~ '[[:cntrl:]]' or r->>'document' ~ '[[:cntrl:]]' or length(kora_private.cartera_krediya_independent_trim(r->>'store')) not between 1 and 160 or length(kora_private.cartera_krediya_independent_trim(r->>'customer')) not between 1 and 240 or length(kora_private.cartera_krediya_independent_trim(r->>'document')) not between 3 and 40 then raise exception 'krediya_invalid_identity_or_status';end if;
  if r->>'created' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'krediya_invalid_date';end if;
  created=(r->>'created')::date;
  if to_char(created,'YYYY-MM-DD')<>r->>'created' or date_trunc('month',created)::date<>p_cohort or created>p_cutoff then raise exception 'krediya_wrong_cohort';end if;
  foreach k in array array['financed_cents','fee_cents','total','cycled','paid','overdue'] loop
   if jsonb_typeof(r->k) is distinct from 'number' or r->>k !~ '^[0-9]{1,16}$' or (r->>k)::numeric>9007199254740991 then raise exception 'krediya_invalid_amount';end if;
  end loop;
  fee=(r->>'fee_cents')::bigint;total=(r->>'total')::integer;cycled=(r->>'cycled')::integer;paid=(r->>'paid')::integer;overdue=(r->>'overdue')::integer;
  if (r->>'financed_cents')::bigint<=0 or fee<=0 or total not between 1 and 1000 or cycled>total or paid>total or overdue<>greatest(0,cycled-paid) or fee::numeric*total>9007199254740991 then raise exception 'krediya_invalid_installments';end if;
 end loop;
 select jsonb_agg(x||jsonb_build_object('credit',lower(kora_private.cartera_krediya_independent_trim(x->>'credit')),'store',kora_private.cartera_krediya_independent_trim(x->>'store'),'customer',kora_private.cartera_krediya_independent_trim(x->>'customer'),'document',kora_private.cartera_krediya_independent_trim(x->>'document')) order by lower(kora_private.cartera_krediya_independent_trim(x->>'credit')) collate "C") into canonical_rows from jsonb_array_elements(p_rows) x;
 digest=encode(sha256(convert_to(canonical_rows::text,'UTF8')),'hex');
 select id,request_id,file_sha256,payload_sha256,cohort,cutoff,row_count into c from kora_private.cartera_krediya_independent_cut where request_id=p_request;
 if c.id is not null and exists(select 1 from kora_private.cartera_krediya_independent_retired where cut_id=c.id) then raise exception 'krediya_retired_request';end if;
 if c.id is null then
  select count(*) into active_count from kora_private.cartera_krediya_independent_cut q where q.cohort=p_cohort and q.cutoff=p_cutoff and not exists(select 1 from kora_private.cartera_krediya_independent_retired z where z.cut_id=q.id);
  if active_count>1 then raise exception 'krediya_idempotency_conflict';end if;
  select q.id,q.request_id,q.file_sha256,q.payload_sha256,q.cohort,q.cutoff,q.row_count into c from kora_private.cartera_krediya_independent_cut q where q.cohort=p_cohort and q.cutoff=p_cutoff and not exists(select 1 from kora_private.cartera_krediya_independent_retired z where z.cut_id=q.id);
 end if;
 if c.id is null then
  insert into kora_private.cartera_krediya_independent_cut(request_id,file_sha256,payload_sha256,cohort,cutoff,row_count)
  values(p_request,p_hash,digest,p_cohort,p_cutoff,jsonb_array_length(p_rows)) on conflict do nothing returning id into fresh;
  select id,request_id,file_sha256,payload_sha256,cohort,cutoff,row_count into c from kora_private.cartera_krediya_independent_cut where request_id=p_request;
 end if;
 if c.id is null or (c.request_id=p_request and c.file_sha256<>p_hash) or c.payload_sha256<>digest or c.cohort<>p_cohort or c.cutoff<>p_cutoff then raise exception 'krediya_idempotency_conflict';end if;
 if fresh is not null then
  insert into kora_private.cartera_krediya_independent_row(cut_id,credit,observation)
  select fresh,lower(btrim(x->>'credit')),x||jsonb_build_object('credit',lower(btrim(x->>'credit')),'active_overdue',case when x->>'status'='cancelled_approved' then 0 else (x->>'overdue')::integer end)
  from jsonb_array_elements(canonical_rows) x;
 end if;
 return jsonb_build_object('id',c.id,'row_count',c.row_count,'file_sha256',c.file_sha256,'duplicate',fresh is null,'status','observations_recorded','payments_registered',false);
end $$;
revoke all on function kora_private.cartera_krediya_independent_save(uuid,text,date,date,jsonb) from public,anon,authenticated,service_role;

-- Narrow local projection. This is not an endpoint and has no grants.
create function kora_private.cartera_krediya_independent_read(p_id uuid,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_id is null or p_limit is null or p_limit not between 1 and 100 or (p_after is not null and p_after !~ '^[a-z0-9_-]{3,80}$') then raise exception 'krediya_invalid_page';end if;
 select jsonb_build_object('id',c.id,'cohort',c.cohort,'cutoff',c.cutoff,'row_count',c.row_count,'file_sha256',c.file_sha256,
 'observations',p.items,'has_more',p.total>p_limit,'next_after',case when p.total>p_limit then p.last_credit else null end)
 into result from kora_private.cartera_krediya_independent_cut c cross join lateral (
  select coalesce(jsonb_agg(jsonb_build_object('credit',x.credit,'store',x.observation->>'store',
   'customer',x.observation->>'customer','created',x.observation->>'created','status',x.observation->>'status',
   'total',x.observation->'total','cycled',x.observation->'cycled','paid',x.observation->'paid',
   'reported_overdue',x.observation->'overdue','active_overdue',x.observation->'active_overdue',
   'fee_cents',x.observation->'fee_cents','financed_cents',x.observation->'financed_cents') order by x.credit)
   filter(where x.seq<=p_limit),'[]'::jsonb) items,count(*) total,max(x.credit) filter(where x.seq<=p_limit) last_credit
  from (select credit,observation,row_number() over(order by credit) seq
   from kora_private.cartera_krediya_independent_row where cut_id=p_id and (p_after is null or credit>p_after collate "C")
   order by credit limit p_limit+1) x
 ) p where c.id=p_id;
 if result is null then raise exception 'krediya_cut_not_found';end if;
 return result;
end $$;
revoke all on function kora_private.cartera_krediya_independent_read(uuid,text,integer) from public,anon,authenticated,service_role;
-- Dedicated KrediYA candidate
-- The dedicated session has no direct table access; no import or payment endpoint.
grant select(id,cohort,cutoff,row_count,received_at,file_sha256) on kora_private.cartera_krediya_independent_cut to kora_cartera_operator;
grant select(cut_id,credit,observation) on kora_private.cartera_krediya_independent_row to kora_cartera_operator;
create policy cartera_krediya_cut_allow on kora_private.cartera_krediya_independent_cut for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_cut_bound on kora_private.cartera_krediya_independent_cut as restrictive for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_row_allow on kora_private.cartera_krediya_independent_row for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_row_bound on kora_private.cartera_krediya_independent_row as restrictive for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.cartera_krediya_independent_read(uuid,text,integer) to kora_cartera_operator;
grant create on schema public to kora_cartera_operator;

do $cartera_coverage_source$
begin
 if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
    where oid='kora_private.cobra_cobertura_calcular()'::regprocedure) is distinct from '3a931e313e762e0382ba5c81007ffbbe' then
  raise exception 'cartera_historical_coverage_source_changed';
 end if;
end $cartera_coverage_source$;
create function kora_private.cartera_krediya_calcular_costos() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not exists(select 1 from pg_catalog.pg_roles where rolname=current_user and (rolbypassrls or rolsuper)) then raise exception 'cobra_coverage_rls_owner_invalid' using errcode='42501';end if;
 if not coalesce(public.cobra_quality_operator(),false) or current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) or not exists(select 1 from kora_private.cobra_cobertura_autorizados a join public.perfiles p on p.id=a.user_id where a.user_id=(select public.cartera_subject()) and p.activo) then return null; end if;
 if (select count(*) from kora_private.cobra_cobertura_historica)>10000 then raise exception 'cobra_coverage_scope_required';end if;
 with sources as (
  select o.id,o.external_id,
   case when nullif(o.normalized_data->>'fecha','') is null then (o.operation_at at time zone 'America/Bogota')::date
        when o.normalized_data->>'fecha' ~ '^\d{4}-\d{2}-\d{2}$' then (o.normalized_data->>'fecha')::date
        when o.normalized_data->>'fecha' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?([Zz]|[+-][0-9]{2}:[0-9]{2})$' then ((o.normalized_data->>'fecha')::timestamptz at time zone 'America/Bogota')::date
        when o.normalized_data->>'fecha' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?$' then (o.normalized_data->>'fecha')::timestamp::date
        else null end as venta,
   case when o.policy_snapshot#>>'{krediya_v2,provision}' ~ '^-?[0-9]+(\.[0-9]{1,2})?$' then (o.policy_snapshot#>>'{krediya_v2,provision}')::numeric else null end provision,
   exists(select 1 from public.aliados_reversiones r where r.original_operation_id=o.id) reversed
  from public.liquidation_operations o join public.liquidations l on l.id=o.liquidation_id
  where o.plataforma='krediya' and o.reconocida and l.approved_at is not null and l.approved_by is not null and l.frozen_at is not null
 ), source_counts as (
  select lower(external_id) credit_id,count(*) n,min(date_trunc('month',venta)::date) mes,bool_or(reversed) any_reversed
  from sources group by lower(external_id)
 ), active_costs as (
  select h.* from kora_private.cobra_cobertura_historica h
  where not exists(select 1 from kora_private.cobra_cobertura_correcciones x where x.target_id=h.id)
 ), active_credit_ids as (
  select distinct lower(credit_id) credit_id from active_costs
 ), generated as (
  select date_trunc('month',s.venta)::date mes,count(*) operaciones,count(*) filter(where s.provision is null) incompletas,count(*) filter(where s.reversed) reversiones,count(*) filter(where c.n>1) duplicadas,sum(s.provision) provision
  from sources s left join source_counts c on c.credit_id=lower(s.external_id) where s.venta is not null group by 1
 ), costs as (
  select h.cohort_month mes,sum(h.amount_pesos) filter(where h.kind='installments') cuotas,sum(h.amount_pesos) filter(where h.kind='cancellation') anulaciones,count(*) eventos,count(*) filter(where c.n is distinct from 1 or c.mes is distinct from h.cohort_month or c.any_reversed) sin_vinculo
  from active_costs h left join source_counts c on c.credit_id=lower(h.credit_id) group by h.cohort_month
 ), live_costs as (
  select coalesce(r.cohort_month,e.cohort_month) mes,sum(e.amount_cents)::numeric/100 gastos,
   count(*) filter (where r.id is null or s.id is null or date_trunc('month',s.venta)::date is distinct from r.cohort_month or s.reversed) usos_sin_vinculo,
   count(*) filter (where ac.credit_id is not null) posibles_duplicados
  from public.cobra_provision_actions e left join public.cobra_provision_actions r on r.id=e.parent_id and r.kind='request'
  left join sources s on s.id=r.operation_id left join active_credit_ids ac on ac.credit_id=lower(s.external_id)
  where e.kind='execute' group by coalesce(r.cohort_month,e.cohort_month)
 ), prior as (
  select source_month mes,sum(prior_used_cents)::numeric/100 sin_asignar from public.cobra_provision_fundings group by source_month
 ), months as (select mes from generated union select mes from costs union select mes from live_costs union select mes from prior),
 entries as (
  select m.mes,g.operaciones,coalesce(g.incompletas,0) incompletas,coalesce(g.reversiones,0) reversiones,coalesce(g.duplicadas,0) duplicadas,g.provision,
   coalesce(c.cuotas,0) cuotas,coalesce(c.anulaciones,0) anulaciones,coalesce(c.eventos,0) eventos,coalesce(c.sin_vinculo,0)+coalesce(l.usos_sin_vinculo,0) sin_vinculo,
   coalesce(l.gastos,0) gastos_nuevos,coalesce(l.posibles_duplicados,0) posibles_duplicados,coalesce(p.sin_asignar,0) historico_sin_asignar
  from months m left join generated g on g.mes=m.mes left join costs c on c.mes=m.mes left join live_costs l on l.mes=m.mes left join prior p on p.mes=m.mes
 )
 select jsonb_build_object('version',1,'invalid_dates',(select count(*) from sources where venta is null),'items',(select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'credit',h.credit_id,'month',h.cohort_month,'kind',h.kind,'amount_pesos',h.amount_pesos,'effective_date',h.effective_date) order by h.cohort_month,h.recorded_at,h.id),'[]'::jsonb) from kora_private.cobra_cobertura_historica h where not exists(select 1 from kora_private.cobra_cobertura_correcciones x where x.target_id=h.id)),'months',coalesce(jsonb_agg(jsonb_build_object('month',mes,'operations',operaciones,'missing',incompletas,'reversals',reversiones,'duplicates',duplicadas,'unmatched',sin_vinculo,'provision_pesos',case when incompletas=0 and reversiones=0 and duplicadas=0 then round(provision)::bigint else null end,'installments_pesos',cuotas,'cancellations_pesos',anulaciones,'new_uses_pesos',round(gastos_nuevos)::bigint,'potential_duplicates',posibles_duplicados,'unallocated_prior_pesos',round(historico_sin_asignar)::bigint,'events',eventos) order by mes),'[]'::jsonb)) into result from entries;
 if (result->>'invalid_dates')::integer>0 then raise exception 'cobra_coverage_date_incomplete';end if;
 return result;
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then raise exception 'cobra_coverage_date_incomplete';
end$$;
revoke all on function kora_private.cartera_krediya_calcular_costos() from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
grant execute on function kora_private.cartera_krediya_calcular_costos() to kora_cartera_operator;
create function public.cartera_operador_krediya_leer(p_dataset text,p_id uuid default null,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor jsonb; result jsonb; after_uuid uuid;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  actor:=kora_private.cartera_actor();perform kora_private.cartera_require_contract();
  if not coalesce((actor->>'manage')::boolean,false) then raise sqlstate 'PT403' using message='cartera_quality_capability_required';end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'krediya_invalid_page';end if;
  if p_dataset='krediya_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'krediya_invalid_cursor';end if;
   after_uuid=p_after::uuid;
   with page as materialized (select id,cohort,cutoff,row_count,received_at,file_sha256,exists(select 1 from kora_private.cartera_krediya_independent_retired t where t.cut_id=c.id) as retired from kora_private.cartera_krediya_independent_cut c where after_uuid is null or id>after_uuid order by id limit p_limit+1),
   numbered as (select *,row_number() over(order by id) seq from page)
   select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',id,'cohort',cohort,'cutoff',cutoff,'row_count',row_count,'received_at',received_at,'file_sha256',file_sha256,'retired',retired) order by id) filter(where seq<=p_limit),'[]'::jsonb),'has_more',count(*)>p_limit,'next_after',case when count(*)>p_limit then max(id::text) filter(where seq<=p_limit) else null end) into result from numbered;
   return result;
  elsif p_dataset='krediya_cut' then
   return kora_private.cartera_krediya_independent_read(p_id,p_after,p_limit);
  elsif p_dataset='legacy_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then
    raise exception 'krediya_invalid_cursor';
   end if;
   with page as (
    select id,cohort_month,cutoff,row_count,file_sha256 from public.cobra_krediya_cuts
    where p_after is null or id>p_after::uuid order by id limit p_limit
   )
   select coalesce(jsonb_agg(to_jsonb(page) order by id),'[]'::jsonb) into result from page;
   return result;
  elsif p_dataset='legacy_cut' then
   if p_id is null or (p_after is not null and p_after !~ '^[a-z0-9_-]{3,80}$') then raise exception 'krediya_invalid_cursor';end if;
   with cut as materialized (
    select id,cohort_month,cutoff,row_count,file_sha256,observations from public.cobra_krediya_cuts
    where id=p_id and row_count between 1 and 10000 and jsonb_typeof(observations)='array'
   ), page as materialized (
    select x,lower(btrim(x->>'contract')) collate "C" as credit
    from cut cross join lateral jsonb_array_elements(observations) x
    where p_after is null or lower(btrim(x->>'contract')) collate "C">p_after collate "C"
    order by credit limit p_limit+1
   ), numbered as (
    select *,row_number() over(order by credit) as seq from page
   ), projection as (
    select coalesce(jsonb_agg(jsonb_build_object('credit',credit,'store',btrim(x->>'store'),
     'customer',btrim(x->>'customer'),'operation_id',x->>'operation_id','financed_cents',x->'financed_cents',
     'status','signed_approved','reported_overdue',x->'overdue','fee_cents',x->'fee_cents')
     order by credit) filter(where seq<=p_limit),'[]'::jsonb) as observations,
     count(*)>p_limit as has_more,max(credit) filter(where seq=p_limit) as cursor
    from numbered
   )
   select jsonb_build_object('id',cut.id,'cohort',cut.cohort_month,'cutoff',cut.cutoff,
    'row_count',cut.row_count,'file_sha256',cut.file_sha256,'observations',projection.observations,
    'has_more',projection.has_more,'next_after',case when projection.has_more then projection.cursor end)
   into result from cut cross join projection where jsonb_array_length(cut.observations)=cut.row_count;
   if result is null then raise exception 'krediya_legacy_incomplete';end if;
   return result;
  elsif p_dataset='historical_costs' then
   if p_id is not null or p_after is not null then raise exception 'krediya_invalid_cursor';end if;
   result:=kora_private.cartera_krediya_calcular_costos();
   return jsonb_build_object('available',result is not null,'coverage',result);
  else raise exception 'krediya_dataset_denied';end if;
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
revoke all on function public.cartera_operador_krediya_leer(text,uuid,text,integer) from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_leer(text,uuid,text,integer) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_leer(text,uuid,text,integer) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;
-- Dedicated KrediYA candidate
-- Values and file hash are user-supplied; no payment, store or liquidation writes.
grant select(request_id,file_sha256,payload_sha256) on kora_private.cartera_krediya_independent_cut to kora_cartera_operator;
grant insert(request_id,file_sha256,payload_sha256,cohort,cutoff,row_count) on kora_private.cartera_krediya_independent_cut to kora_cartera_operator;
grant insert(cut_id,credit,observation) on kora_private.cartera_krediya_independent_row to kora_cartera_operator;
create policy cartera_krediya_cut_insert on kora_private.cartera_krediya_independent_cut for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_cut_insert_bound on kora_private.cartera_krediya_independent_cut as restrictive for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_row_insert on kora_private.cartera_krediya_independent_row for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_row_insert_bound on kora_private.cartera_krediya_independent_row as restrictive for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.cartera_krediya_independent_trim(text) to kora_cartera_operator;
grant select(cut_id) on kora_private.cartera_krediya_independent_retired to kora_cartera_operator;
create policy cartera_krediya_retired_read on kora_private.cartera_krediya_independent_retired for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.cartera_krediya_independent_save(uuid,text,date,date,jsonb) to kora_cartera_operator;

create table kora_private.cartera_krediya_import_receipt(
 request_id uuid primary key,cut_id uuid not null references kora_private.cartera_krediya_independent_cut(id),
 actor_id uuid not null,source_name text not null check(length(source_name) between 1 and 180),
 file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),provider_verified boolean not null default false check(provider_verified=false),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table kora_private.cartera_krediya_import_receipt enable row level security;
alter table kora_private.cartera_krediya_import_receipt force row level security;
revoke all on kora_private.cartera_krediya_import_receipt from public,anon,authenticated,service_role,kora_cartera_operator,kora_cartera_session;
grant select,insert on kora_private.cartera_krediya_import_receipt to kora_cartera_operator;
create policy cartera_krediya_receipt_allow on kora_private.cartera_krediya_import_receipt to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy cartera_krediya_receipt_bound on kora_private.cartera_krediya_import_receipt as restrictive to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create trigger krediya_receipt_immutable before update or delete on kora_private.cartera_krediya_import_receipt for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger krediya_receipt_no_truncate before truncate on kora_private.cartera_krediya_import_receipt for each statement execute function kora_private.cartera_krediya_independent_immutable();

grant create on schema public to kora_cartera_operator;
create function public.cartera_operador_krediya_importar(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_source_name text,p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor jsonb; actor_id uuid; saved jsonb; receipt kora_private.cartera_krediya_import_receipt;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  actor:=kora_private.cartera_actor();perform kora_private.cartera_require_contract();
  if not coalesce((actor->>'manage')::boolean,false) then raise sqlstate 'PT403' using message='cartera_quality_capability_required';end if;
  actor_id:=(actor->'profile'->>'id')::uuid;
  if p_source_name is null or length(btrim(p_source_name)) not between 1 and 180 or p_source_name ~ '[[:cntrl:]]' then raise exception 'krediya_invalid_source_name';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||p_cohort::text,0));
  if exists(select 1 from public.cobra_krediya_cuts where cohort_month=p_cohort and cutoff=p_cutoff) then
   return kora_private.cartera_error('PT400','cartera_legacy_cut_already_exists');
  end if;
  saved:=kora_private.cartera_krediya_independent_save(p_request,p_hash,p_cohort,p_cutoff,p_rows);
  insert into kora_private.cartera_krediya_import_receipt(request_id,cut_id,actor_id,source_name,file_sha256)
   values(p_request,(saved->>'id')::uuid,actor_id,btrim(p_source_name),p_hash) on conflict do nothing;
  select * into receipt from kora_private.cartera_krediya_import_receipt where request_id=p_request;
  if receipt.request_id is null or receipt.cut_id is distinct from (saved->>'id')::uuid or receipt.actor_id is distinct from actor_id or receipt.source_name is distinct from btrim(p_source_name) or receipt.file_sha256 is distinct from p_hash then raise exception 'krediya_receipt_conflict';end if;
  return saved||jsonb_build_object('provider_verified',false,'source','user_supplied');
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
revoke all on function public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb) from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;

do $rewrite$
declare d text;old text;replacement text;
begin
 d:=pg_get_functiondef('kora_private.cartera_assert_session_surface()'::regprocedure);
 old:=$a$'kora_confirmacion_deuda_pre_request')$a$;
 replacement:=$a$'kora_confirmacion_deuda_pre_request','cartera_operador_krediya_leer','cartera_operador_krediya_importar','cartera_operador_krediya_gestion')$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_allow_anchor_changed';end if;
 d:=replace(d,old,replacement);
 old:=$a$('cartera_operador_solicitar_provision','public.cartera_operador_solicitar_provision(uuid,jsonb)',null)$a$;
 replacement:=$a$('cartera_operador_solicitar_provision','public.cartera_operador_solicitar_provision(uuid,jsonb)',null),
 ('cartera_operador_krediya_leer','public.cartera_operador_krediya_leer(text,uuid,text,integer)',null),
 ('cartera_operador_krediya_importar','public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb)',null),
 ('cartera_operador_krediya_gestion','public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)',null)$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_shape_anchor_changed';end if;
 execute replace(d,old,replacement);
 d:=pg_get_functiondef('kora_private.cartera_api_pre_request()'::regprocedure);
 old:=$a$'rpc/cartera_operador_solicitar_provision')$a$;
 replacement:=$a$'rpc/cartera_operador_solicitar_provision','rpc/cartera_operador_krediya_leer','rpc/cartera_operador_krediya_importar','rpc/cartera_operador_krediya_gestion')$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_route_anchor_changed';end if;
 execute replace(d,old,replacement);
end $rewrite$;

grant create on schema public to kora_cartera_operator;
set local role kora_cartera_operator;
do $krediya_bootstrap$
declare source text; anchor text:=$return$return actor||jsonb_build_object('restricted',true);$return$;
begin
 source:=pg_catalog.pg_get_functiondef('public.cartera_operador_inicio()'::regprocedure);
 if pg_catalog.length(source)-pg_catalog.length(pg_catalog.replace(source,anchor,''))<>pg_catalog.length(anchor) then
  raise exception 'cartera_krediya_bootstrap_anchor_changed';
 end if;
 execute pg_catalog.replace(source,anchor,$return$return actor||jsonb_build_object('restricted',true,'krediya_independent',true);$return$);
end $krediya_bootstrap$;
reset role;
revoke create on schema public from kora_cartera_operator;

create table kora_private.cartera_krediya_events(
 event_no bigint generated always as identity primary key,
 request_id uuid not null unique,
 cut_id uuid not null,
 credit text collate "C" not null,
 actor_id uuid not null,
 event_type text not null,
 channel text not null,
 note text not null,
 promise_date date,
 promise_amount bigint,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(cut_id,credit) references kora_private.cartera_krediya_independent_row(cut_id,credit)
);
alter table kora_private.cartera_krediya_events enable row level security;
alter table kora_private.cartera_krediya_events force row level security;
revoke all on kora_private.cartera_krediya_events from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
revoke all on sequence kora_private.cartera_krediya_events_event_no_seq from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
create index cartera_krediya_events_history_idx on kora_private.cartera_krediya_events(credit,event_no);
create trigger cartera_krediya_events_immutable before update or delete on kora_private.cartera_krediya_events
 for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger cartera_krediya_events_no_truncate before truncate on kora_private.cartera_krediya_events
 for each statement execute function kora_private.cartera_krediya_independent_immutable();

create function kora_private.cartera_krediya_gestion(
 p_cut_id uuid,p_credit text,p_request uuid,p_type text,p_channel text,p_note text,
 p_promise_date date,p_promise_amount bigint,p_after bigint,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $management$
declare retired_row kora_private.cartera_krediya_independent_retired; cohort_date date;cut_date date;credit_status text;v_actor uuid;e kora_private.cartera_krediya_events;fresh bigint;items jsonb;more boolean;cursor_id bigint;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session'
 or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false)
 or not coalesce(public.cobra_quality_operator(),false) then
  raise sqlstate 'PT403' using message='cartera_quality_capability_required';
 end if;
 perform kora_private.cartera_require_contract();
 v_actor:=public.cartera_subject();
 if p_type='retire_cut' then
  if v_actor is null or p_cut_id is null or p_request is null or p_credit is not null or p_channel is not null
   or p_promise_date is not null or p_promise_amount is not null or p_after is not null or p_limit is not null
   or p_note is null or length(btrim(p_note)) not between 5 and 600 then
   raise sqlstate 'PT400' using message='cartera_invalid_retirement';
  end if;
  select c.cohort into cohort_date from kora_private.cartera_krediya_independent_cut c where c.id=p_cut_id;
  if not found then raise sqlstate 'PT404' using message='cartera_cut_unavailable';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||cohort_date::text,0));
  insert into kora_private.cartera_krediya_independent_retired(cut_id,request_id,actor_id,reason)
  values(p_cut_id,p_request,v_actor,btrim(p_note)) on conflict do nothing returning * into retired_row;
  if found then
   return jsonb_build_object('cut_id',p_cut_id,'retired',true,'duplicate',false,
    'payments_changed',false,'stores_changed',false,'liquidations_changed',false);
  end if;
  select * into retired_row from kora_private.cartera_krediya_independent_retired where request_id=p_request;
  if not found or (retired_row.cut_id,retired_row.actor_id,retired_row.reason) is distinct from (p_cut_id,v_actor,btrim(p_note)) then
   raise sqlstate '23505' using message='cartera_retirement_request_conflict';
  end if;
  return jsonb_build_object('cut_id',p_cut_id,'retired',true,'duplicate',true,
   'payments_changed',false,'stores_changed',false,'liquidations_changed',false);
 end if;
 if v_actor is null or p_cut_id is null or p_credit is null or p_credit !~ '^[a-z0-9_-]{3,80}$' then
  raise sqlstate 'PT400' using message='cartera_invalid_credit';
 end if;
 select c.cohort,c.cutoff,r.observation->>'status' into cohort_date,cut_date,credit_status
 from kora_private.cartera_krediya_independent_cut c
 join kora_private.cartera_krediya_independent_row r on r.cut_id=c.id
 where c.id=p_cut_id and r.credit=p_credit;
 if not found then raise sqlstate 'PT404' using message='cartera_credit_unavailable';end if;

 if p_request is null then
  if p_type is not null or p_channel is not null or p_note is not null or p_promise_date is not null or p_promise_amount is not null
   or p_limit is null or p_limit not between 1 and 100 or p_after<1 then
   raise sqlstate 'PT400' using message='cartera_invalid_history';
  end if;
  with page as materialized (
   select q.* from kora_private.cartera_krediya_events q
   join kora_private.cartera_krediya_independent_cut c on c.id=q.cut_id
   where c.cohort=cohort_date and q.credit=p_credit and (p_after is null or q.event_no>p_after)
   order by q.event_no limit p_limit+1
  ), numbered as (select *,row_number() over(order by event_no) as seq from page)
  select coalesce(jsonb_agg(jsonb_build_object('id',event_no,'request_id',request_id,'cut_id',cut_id,
   'event_type',event_type,'channel',channel,'note',note,'promise_date',promise_date,
   'promise_amount',promise_amount,'created_at',created_at) order by event_no) filter(where seq<=p_limit),'[]'::jsonb),
   count(*)>p_limit,max(event_no) filter(where seq=p_limit)
  into items,more,cursor_id from numbered;
  return jsonb_build_object('items',items,'has_more',more,'next_after',case when more then cursor_id end);
 end if;

 if p_after is not null or p_limit is not null or p_type is null or p_type not in ('contact_attempt','contacted','note','promise')
  or p_channel is null or p_channel not in ('call','whatsapp','email','platform','internal')
  or p_note is null or length(btrim(p_note)) not between 1 and 600
  or (p_type='promise' and (p_promise_date is null or p_promise_amount is null or p_promise_amount not between 1 and 90071992547409))
  or (p_type<>'promise' and (p_promise_date is not null or p_promise_amount is not null)) then
  raise sqlstate 'PT400' using message='cartera_invalid_management';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||cohort_date::text,0));
 select * into e from kora_private.cartera_krediya_events where request_id=p_request;
 if not found then
  if p_type='promise' and p_promise_date<(clock_timestamp() at time zone 'America/Bogota')::date then
   raise sqlstate 'PT400' using message='cartera_invalid_management';
  end if;
  lock table public.cobra_krediya_cuts in share mode;
  if credit_status is distinct from 'signed_approved'
   or exists(select 1 from kora_private.cartera_krediya_independent_retired where cut_id=p_cut_id)
   or exists(select 1 from kora_private.cartera_krediya_independent_cut where cohort=cohort_date and cutoff>cut_date)
   or exists(select 1 from public.cobra_krediya_cuts where cohort_month=cohort_date and cutoff>=cut_date) then
   raise sqlstate 'PT400' using message='cartera_credit_unavailable';
  end if;
  insert into kora_private.cartera_krediya_events(request_id,cut_id,credit,actor_id,event_type,channel,note,promise_date,promise_amount)
  values(p_request,p_cut_id,p_credit,v_actor,p_type,p_channel,btrim(p_note),p_promise_date,p_promise_amount)
  on conflict(request_id) do nothing returning event_no into fresh;
  select * into e from kora_private.cartera_krediya_events where request_id=p_request;
 end if;
 if (e.cut_id,e.credit,e.actor_id,e.event_type,e.channel,e.note,e.promise_date,e.promise_amount)
  is distinct from (p_cut_id,p_credit,v_actor,p_type,p_channel,btrim(p_note),p_promise_date,p_promise_amount) then
  raise sqlstate '23505' using message='cartera_management_request_conflict';
 end if;
 return jsonb_build_object('id',e.event_no,'request_id',e.request_id,'cut_id',e.cut_id,'credit',e.credit,
  'event_type',e.event_type,'duplicate',fresh is null,'payment_created',false,'message_sent',false);
end $management$;
revoke all on function kora_private.cartera_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)
 from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
grant execute on function kora_private.cartera_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) to kora_cartera_operator;

grant create on schema public to kora_cartera_operator;
create function public.cartera_operador_krediya_gestion(
 p_cut_id uuid,p_credit text,p_request uuid default null,p_type text default null,p_channel text default null,
 p_note text default null,p_promise_date date default null,p_promise_amount bigint default null,
 p_after bigint default null,p_limit integer default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $gateway$
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session'
 or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then
  return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');
 end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then
  return kora_private.cartera_error('PT429','cartera_request_limit');
 end if;
 begin
  return kora_private.cartera_krediya_gestion(p_cut_id,p_credit,p_request,p_type,p_channel,p_note,
   p_promise_date,p_promise_amount,p_after,p_limit);
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end $gateway$;
revoke all on function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)
 from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;

select kora_private.cartera_assert_ready();
do $cartera_reviewed_transition$
begin
 if kora_private.cartera_catalog_fingerprint() is distinct from '376660330a59ae15b7bfe43e175ecf73e1d7492859a59dd6414955b9e445e4f8' then
  raise exception 'cartera_transition_after_catalog_mismatch';
 end if;
 update kora_private.cartera_contract
 set fingerprint='376660330a59ae15b7bfe43e175ecf73e1d7492859a59dd6414955b9e445e4f8'
 where singleton and not enabled and fingerprint='e79c128affbe35d9182fc8fad6573a236c6148a7a11ba81f745cb36cc24e9517';
 if not found then raise exception 'cartera_transition_recorded_catalog_mismatch';end if;
end $cartera_reviewed_transition$;
commit;