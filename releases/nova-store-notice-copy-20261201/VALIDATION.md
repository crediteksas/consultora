# Store correction notice copy — 2026-12-01

Only WhatsApp message composition changes. The old store fallback called a nonterminal correction “Rechazado”. The patch uses the existing scoped commercial projection to tell the store the exact correction, with the same protected direct link. Approved copy requires the stored decision, canProcess and unexpired validity. Delivered cases report delivery. Missing/stale revision or store fails closed. No decision, query, reference, consent, recipient, permission, template or scheduling logic changes.

The store read now includes valid_until, delivered_at and updated_at from the same already scoped row. Other table access is unchanged. Andrea message composition is unchanged.

Nine fictional tests passed, including the actual sender and actual bounded response parser, selected-column mocks, expiry/nonprocessable/missing validity, completed delivery, foreign scope/revision rejection, body1024-character bound, and byte-boundary isolation. Syntax and isolated Wrangler4.169.1 dry upload passed. The first harness lacked bounded2/readText; its failure was corrected in the harness and re-reviewed. No candidate deployment occurred before approval.

Official template component documentation read: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components — body max1024. The existing template body, reference max130 and update max650 remain under that bound.

Production is captured in baseline/; guards preserve bindings, secrets, config, routes and cron. Only creditek-nova will be deployed. creditek-clientes is byte-identical and will not be deployed. Canonical shared checkout and unrelated pending files remain untouched. Only this release directory will be committed.

Operational notification requests are separate from this code: three latest-revision Andrea notices were inserted idempotently, and delivery was confirmed; Creditel Chinú's existing latest notice was already delivered. Customer decisions were untouched. Direct store messages require a confirmed contact. Distritoys has one active Ailin login with the phone previously supplied by Oscar; Chinucell and Creditel Chinú contacts are awaiting Oscar's reply.
