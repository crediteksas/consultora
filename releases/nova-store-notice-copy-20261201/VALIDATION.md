# Store correction notice copy — 2026-12-01

Only WhatsApp message composition changes. The old store fallback called a nonterminal correction “Rechazado”. The patch uses the existing scoped commercial projection to tell the store the exact correction, with the same protected direct link. Approved copy requires the stored decision, canProcess and unexpired validity. Delivered cases report delivery. Missing/stale revision or store fails closed. No decision, query, reference, consent, recipient, permission, template or scheduling logic changes.

The store read now includes valid_until, delivered_at and updated_at from the same already scoped row. Other table access is unchanged. Andrea message composition is unchanged.

Nine fictional tests passed, including the actual sender and actual bounded response parser, selected-column mocks, expiry/nonprocessable/missing validity, completed delivery, foreign scope/revision rejection, body1024-character bound, and byte-boundary isolation. Syntax and isolated Wrangler4.169.1 dry upload passed. The first harness lacked bounded2/readText; its failure was corrected in the harness and re-reviewed. No candidate deployment occurred before approval.

Official template component documentation read: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components — body max1024. The existing template body, reference max130 and update max650 remain under that bound.

Production is captured in baseline/; guards preserve bindings, secrets, config, routes and cron. Only creditek-nova will be deployed. creditek-clientes is byte-identical and will not be deployed. Canonical shared checkout and unrelated pending files remain untouched. Only this release directory will be committed.

Operational notification requests are separate from this code: three latest-revision Andrea notices were inserted idempotently, and delivery was confirmed; Creditel Chinú's existing latest notice was already delivered. Customer decisions were untouched. Direct store messages require a confirmed contact. Distritoys has one active Ailin login with the phone previously supplied by Oscar; Chinucell and Creditel Chinú contacts are awaiting Oscar's reply.

Published: product commit297d7b78, creditek-nova version79a2af53-a9a5-46d6-bf9f-ecaa6f737594 at100%. Code and all settings, bindings, routes and cron schedules passed postflight; clientes unchanged and not deployed. The product commit was pushed before publication.

Operational follow-up: latest-revision Andrea alerts for all4 cases have delivered receipts (3 newly queued idempotently,1 already delivered). After postflight, the store contact for Distritoys was set to its single active Ailin membership phone previously supplied by Oscar; the transaction checked active requester role, exact phone, no conflicting contact and no unrelated queued store notices. Two store notices were queued idempotently for the current revisions. Customer decisions, references, photos and provider queries were untouched. Chinucell and Creditel Chinú direct contact numbers remain requested from Oscar.
