# NOVA: consulta de Aló con plazos finitos y pendientes concretos

La prueba anterior de35segundos no cubría promesas de Chrome anteriores al temporizador ni la limpieza final. Se reprodujo un envío que seguía pendiente después de120segundos en el código original. No se capturó un diagnóstico de Chrome del incidente exacto de hoy, por lo que no se atribuye ese evento a una API específica.

La extensión0.2.15 limita cada llamada,35segundos totales de ejecución y4segundos para limpieza, reservando35segundos de la misma concesión para limpieza, confirmación y margen. Check y finish tienen además plazos absolutos antes del vencimiento. Una respuesta tardía se descarta; solo se limpian pestañas propias del portal. No hay reenvío automático después de activar la consulta. La pérdida de la comprobación de salud posterior a un guardado confirmado no pausa la cola.

NOVA actualiza únicamente el expediente persistido mediante waitUntil; los avisos conservan su cron y deduplicación existentes. Las pantallas comercial y de seguimiento indican las correcciones y su responsable, sin nombres ni resultados de financieras. Se conservan los estados de autorización, consentimiento revocado y entrega, y se distingue expiración de decisión de expiración de consentimiento. No cambian las reglas financieras, SQL ni los permisos.

Validación:56pruebas locales con datos ficticios, incluidos controlador real, reproducción del bloqueo, cuotas/conducta financiera anterior, API/DB con mocks solo en red, renderizador real de tienda y cliente, plazos/limpieza, ausencia de reenvíos y control positivo del envío de referencias. Estas pruebas no certifican latencia futura del proveedor; la instalación y sus hashes se verifican por separado. No se repiten consultas de clientes para esta validación.

La publicación conserva los dos Workers actuales y su configuración a partir de una captura de producción; live-guard.py exige coincidencia previa y verifica código/configuración/rutas/cron después. Solo se instalan cuatro archivos propios de la extensión con backup e integridad comprobados. No se modifica el checkout canónico ni trabajos de otros chats.
