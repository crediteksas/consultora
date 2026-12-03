-- Rutas de cortes del operador autorizado. Conserva la regla de tienda en las demás rutas.
begin;
do $migration$
declare
 guard text := pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 checker text := pg_catalog.pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 anchor constant text := ' perform kora_private.exigir_confirmacion_deuda_api();';
 new_routes constant text := $routes$ if current_setting('role',true)='authenticated' and current_setting('request.method',true)='POST'
 and current_setting('request.path',true) in (
  '/rpc/cobra_krediya_independent_save','rpc/cobra_krediya_independent_save',
  '/rpc/cobra_krediya_independent_read','rpc/cobra_krediya_independent_read',
  '/rpc/cartera_payjoy_guardar','rpc/cartera_payjoy_guardar',
  '/rpc/cartera_payjoy_leer','rpc/cartera_payjoy_leer'
 ) and kora_private.cartera_importador_actual() is not null then
  perform kora_private.cartera_api_pre_request();return;
 end if;
$routes$;
begin
 if md5(guard) <> '9bed256af7305c4752bdde1a865bcb6e'
 or md5(checker) <> '83af5b44598970830fab283ed13c5b39' then
  raise exception 'cartera_rutas_version_inesperada';
 end if;
 perform kora_private.cartera_assert_ready();
 execute replace(guard,anchor,new_routes||anchor);
 if md5(pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) <> '722dcbd838b294cadca94f5588135395' then
  raise exception 'cartera_rutas_no_verificadas';
 end if;
 execute replace(checker,'9bed256af7305c4752bdde1a865bcb6e','722dcbd838b294cadca94f5588135395');
 perform kora_private.cartera_assert_ready();
end $migration$;
commit;
