# NOVA advisor notices — 2026-11-30

Status: PUBLISHED and verified in production. 55 local tests passed; final Claude review APPROVED; production preflight/postflight and exact HTTP artifact checks passed.

The repair keeps document finalization and all original write authorization, OTP limits, financial decisions, consent rules, provider queries and reference mutation handlers unchanged. It adds clear corrective actions in the public follow-up and staff portal. The read-only follow-up is separately signed and fixed at eight hours per issuance; it is never accepted for writes. Only received/pending-synchronization responses can issue it, best-effort after original finalization.

Expired/failed public follow-up no longer conceals the advisor management route. Cached pending categories are explicitly marked last-known and not updated; no cached authorization survives failed validation. Staff notices name the scoped case, next action and protected correction button. Live updates preserve unsaved edits and require confirmation before replacing them. Reference and photo instructions identify the exact reference/photo. Technical photo review remains assigned to Creditek without requesting unnecessary retakes.

## Verification

- 55 Node tests pass, including actual compiled-handler authorization/finalization, cross-purpose token rejection, exact TTL, revocation, source/store isolation, incomplete/held/legacy response compatibility, public rendering, draft preservation, internal/allied reauthentication, and financial/write-function byte identity.
- Both candidate Worker modules and embedded public/staff scripts pass syntax checks.
- Both dry uploads with isolated Wrangler 4.169.1 pass. Repository dependency pins and canonical checkout are unchanged. Dry-upload module bytes match the candidate manifest exactly.
- Browser inspection at 390×844 and desktop confirms exact personal-reference action, front-photo instruction and verified recovery link, expired-session advisor link with explicitly stale categories, draft-preservation notice, and “Puedes continuar” with “¡Sigue vendiendo y ganando!” without provider information.
- All browser data were fictional. No customer query, OTP, outbound message, financial approval or customer mutation was executed for verification.

## Operational limits

- Public follow-up polls every five seconds while visible/online; staff progress refreshes every fifteen seconds. Hidden/offline pages refresh after focus/reconnection.
- New JavaScript must be loaded once. A page already open on old code cannot update itself in place. Read token is memory-only; a full reload after original document-session expiry requires verified recovery or protected staff management.
- The eight-hour read token cannot correct photos, change references, or finalize documents. Existing verified customer/staff paths still enforce those actions.
- UI inspection does not prove that an advisor read a notice or that a customer received an outbound message.
- No real customer photo replacement was exercised. The repair improves the instruction and links to the existing recovery flow.

## Release guards

Baseline code, bindings, settings, routes and cron schedules were captured from production. Preflight refuses concurrent changes. Postflight must verify exact candidate code and preserved configuration. Only creditek-nova and creditek-clientes are in scope. No KORA/AURA/Sofía Worker, database migration or browser connector is deployed.

The production SQL function `kora_nova_reconcile` was read directly before publication: it selects eligible, non-revoked sources **without an existing outbox row** and invokes `kora_nova_finalize`. This covers cases whose original finalization never succeeded, as well as the existing every-five-minute delivery dispatcher. No SQL was executed other than catalog reads.

## Published result

- Product commit: `2dca5d88` on `fix/nova-advisor-alerts-release-20261130`, pushed before production. The release branch is based on current GitHub main and contains only this release; unrelated local canonical commits were not pushed.
- creditek-nova: `60516e9c-da8c-43eb-b069-62f5a9e4dcfa` (100%).
- creditek-clientes: `01675aaf-66c7-4fcb-b5f3-79e8324cd6d1` (100%).
- Exact HTTP content hashes match the published public registration page and staff portal. Invalid fictional read/write credentials returned401 on the actual API configured in the form. The first negative check incorrectly targeted the registration host (404); the verification script was corrected to use the form's API host. No product change was required.
- Code hashes and all bindings, settings, routes, schedules and subdomain settings match expected values. Canonical checkout remained untouched.
- No customer action or outbound notification was executed as a test. Existing loaded pages require one normal reload to receive new JavaScript.
