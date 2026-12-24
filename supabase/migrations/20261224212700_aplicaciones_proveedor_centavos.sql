-- Los giros y movimientos bancarios siguen en pesos enteros.
-- Cada aplicación FIFO conserva los centavos del saldo de la factura.
set local lock_timeout = '3s';
alter table public.banco_creditek_aplicaciones_proveedor
  drop constraint banco_creditek_aplicaciones_proveedor_monto_check,
  add constraint banco_creditek_aplicaciones_proveedor_monto_check
    check (monto > 0 and monto < 'Infinity'::numeric and monto = trunc(monto, 2));
