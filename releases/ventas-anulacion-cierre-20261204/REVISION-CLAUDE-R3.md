# Claude R3 — CHANGES REQUIRED

Revisión observada en https://claude.ai/chat/78b3626f-d560-4bbe-9af3-6db6b31aa3d5 el 4 de diciembre de 2026.
Solo código y pruebas ficticias: 21/21 reproducidas en PGlite; cinco sondeos adicionales.
B1: el fixture genérico excluye service_role de la firma anterior; el grant fijo nuevo lo ampliaba. Pide copiar exactamente ACL anterior y probar igualdad. Esto NO describe los permisos productivos, que se verificaron por separado y no se compartieron.
No bloqueantes: reflejar autorización en ambos registros de auditoría; CHECK de coherencia del recibo; distinguir autorización de entrega física; instalar backend antes de UI y recargar schema cache.
Pestañas antiguas e idempotencia aprobadas acotadamente. Sin aprobación integral ni productiva. R4 debe cerrar B1.
