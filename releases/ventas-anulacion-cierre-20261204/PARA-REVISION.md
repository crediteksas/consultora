# Anulación completa con devolución de efectivo

Candidato separado, sin publicar ni instalar. La venta 4636 permanece activa.

## Cómo quedaría

En **Ventas → Corregir o anular venta**, Gerencia y Auditoría podrán:

1. Seleccionar «Anular venta y devolver inventario».
2. Confirmar que el artículo regresó en buen estado.
3. Autorizar el reembolso completo en efectivo desde la caja de esa tienda.
4. Escribir el motivo y aplicar con trazabilidad.

La operación conserva la venta y el kardex originales como historia; marca la venta anulada, reingresa el artículo una sola vez y registra quién autorizó el importe. Si el día tiene arqueo validado, conserva ese cierre y registra el efecto en caja en la fecha de anulación. No ejecuta transferencias ni acredita que la tienda haya entregado físicamente el dinero.

[Vista móvil del formulario con datos ficticios](preview-390.png) · [Vista escritorio](preview-1100.png)

## Operación solicitada

Solo la venta **4636 de Kredisinu**, por **$20.000**, correspondiente al HARVIC devuelto en buen estado. Reembolso total autorizado por Óscar y reingreso de una unidad. La venta del reemplazo se conserva. La última comprobación real de solo lectura muestra: venta no anulada, cero ajustes de anulación, cero reversos del movimiento original y existencias actuales de cinco unidades. Estos valores deben renovarse justo antes de ejecutar.

## Protección y pruebas

- La nueva firma hereda exactamente los permisos anteriores; no agrega roles. Las pestañas antiguas no pueden anular un día cerrado sin la nueva confirmación.
- Reintentos y solicitudes simultáneas recuperan un único recibo. Un fallo revierte venta, inventario, caja y auditoría juntos.
- Se conservan los bloqueos de créditos conciliados, eCredit/Addi, devoluciones parciales y períodos contables cerrados. Los días abiertos mantienen su flujo anterior, salvo el rechazo explícito de fecha/total anómalos; el censo real seleccionado encontró cero casos.
- **26 pruebas específicas** SQL/interfaz aprobadas. Dos nuevas regresiones confirman que la guardia anterior y su identidad autorizada se conservan.
- PostgreSQL 17.6: recibo `4a4cbb16-57db-494b-a10e-004253122a4b`, 13 comprobaciones por escenario upgrade/rebuild, con conexiones concurrentes. No sumar ambos escenarios como cobertura distinta.
- Modelo combinado con R6: `61f25978-1257-4210-aff9-f2b3187fd15c`, siete comprobaciones por escenario, rollback vacío exacto y bloqueo de rollback cuando existe historia. Modelo ficticio acotado, no certificación integral de la versión actual de Cartera.
- PostgREST 16.5/PG17: `c2fd6c85-0623-477e-9084-095dadb61b3b`, diez controles con JWT inventados, incluidos permisos, firma nueva, sesión vencida y reintento. No es sesión real de Supabase.
- Chrome y WebKit: cuatro combinaciones móvil/escritorio, sin desbordamiento y con reintento simulado. Compilación local y control de permisos del candidato aprobados.
- La migración original R5 es idéntica por SHA a R4; las nuevas pruebas corrigen únicamente una incoherencia de anonimización del adjunto de revisión. Los recibos nativos siguen fijando exactamente el mismo SQL.

## Revisión y publicación

Claude R5 emitió **APPROVED BOUNDED** sobre código y 26 pruebas ficticias; no recibió datos productivos, catálogos, credenciales ni registros. La evidencia de fidelidad real se conserva aparte y no se atribuye a Claude. **Suite oficial final: 1.893/1.893 aprobadas**, incluidas las pruebas específicas; no sumar estas ejecuciones. [Dictamen y límites](REVISION-CLAUDE-R5.md).

**Publicación bloqueada por la cola:** canonical main `8c3a7544` contiene tres commits de Cartera posteriores a producción `c1940c4b`. Su responsable confirmó por coordinación autorizada que la pantalla sigue pausada por una decisión sobre permisos anteriores de Andrea y pidió mantener este candidato separado. El pipeline solo permite main en canonical y no se eludirá ese control. Este candidato no incorpora ni activa esos cambios.

Antes de aplicar: resolver el turno sin mezclar trabajos, renovar fuentes/ACL/estado de venta y sesión real, verificar instalación atómica e historial de migración, integrar el candidato revisado, pasar controles del commit conjunto y publicar por el pipeline oficial. Instalar backend y recargar esquema antes de activar UI. Ejecutar después únicamente la venta autorizada y verificar venta, inventario, cierre original, efecto de caja y recibo persistido. La entrega física del dinero corresponde a la tienda.

La reversión SQL automática se limita a instalación sin historia; con una anulación registrada se conserva la evidencia y se exige corrección hacia adelante. No borrar recibos ni reescribir arqueos. Perfil de pruebas vacío y detenido, contexto Docker default conservado.
