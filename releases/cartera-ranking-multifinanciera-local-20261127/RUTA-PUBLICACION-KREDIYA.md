# Ruta de publicación de KrediYA

El candidato que amplía el precontrol compartido por nombre de ruta y perfil HTTP queda fuera de la propuesta de publicación. El desarrollo debe conservar la confirmación de deuda de las rutas de tienda y el aislamiento de las demás operaciones de KORA.

## Acceso dedicado

KORA ya tiene una rama de precontrol para sesiones dedicadas de Cartera. El primer prototipo debe comprobar si el contrato de sesión existente puede atender el corte y ranking de KrediYA con operaciones de lectura y escritura explícitas y permisos mínimos. La prueba de viabilidad debe incluir a la operadora autorizada y a Gerencia y Auditoría con las capacidades que les corresponden, además de retiro del acceso y operación con confirmación de deuda pendiente. La decisión debe basarse en las funciones efectivamente concedidas por la base y en la identidad verificada. El cliente conservará su lista de operaciones permitidas, sin acceso genérico a la base.

## Validación de la base alojada

El control actual de KORA vincula la activación del contrato a una huella del catálogo. SU-573364 solicita una referencia histórica verificable para explicar la diferencia con la huella registrada. Si esa referencia permite cerrar el cotejo, se vuelve a ejecutar el control oficial con esa evidencia.

Si no se recupera la referencia, la alternativa es proponer una actualización explícita del control de KORA. Debe establecer una referencia aprobada del estado actual mediante verificaciones de solo lectura sobre las dependencias y superficies de acceso pertinentes, incluida la exposición de esquemas, funciones, permisos, políticas, roles y sus relaciones. El contrato debe rechazar evidencia incompleta y cambios que afecten el acceso. El expediente debe registrar qué se verificó del estado actual y qué parte del historial quedó sin reconstruir. La actualización del control necesita su propia revisión y pruebas antes de incorporarse al procedimiento oficial.

## Criterios de salida

- Actualización e instalación desde cero sobre datos ficticios con el mismo candidato.
- Acceso efectivo de cada perfil autorizado y conservación de restricciones para las demás rutas.
- Un solo corte ante un reintento equivalente. El conjunto ficticio tiene 101 registros y dos anulaciones.
- Pagos, saldos de tiendas y liquidaciones iguales antes y después.
- Control oficial conforme para la base alojada, seguido de publicación y una sola carga de septiembre. Después de la carga se cotejan registros, anulaciones y efectos financieros.

## Comprobación alojada del 29 de noviembre

La consulta de solo lectura a `cartera_assert_ready()` se detiene en `cartera_existing_guard_changed`. El control instalado todavía compara el cuerpo con la referencia inicial. La función de entrada actualmente instalada coincide con la definición esperada por la migración revisada `20261127195036_cartera_independiente_confirmacion_tienda.sql`. También coincidieron la comprobación de deuda y la entrada dedicada, cada una con su referencia exacta. El contrato dedicado figura desactivado y la huella global sigue sin coincidir.

La corrección propuesta debe actualizar la expectativa de la función de entrada en la siguiente migración, conservar el cuerpo alojado de esa función y repetir todas las comprobaciones posteriores de `cartera_assert_ready()`. La migración debe exigir evidencia de la referencia global y dejar desactivado el contrato durante la instalación. Este resultado identifica un cambio conocido en una dependencia concreta. Queda por verificar la diferencia global y por ejecutar las comprobaciones posteriores con la expectativa corregida.
