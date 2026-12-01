# Verdict: REJECTED

The overall approach holds up. The lock order is consistent, the `editVersion` fence in `nova_retail_save` is applied every time, edit evidence is immutable, nothing is exposed to browser roles, and the revision bump stops stale manual approvals. Five gaps still need a fix or real evidence before publication. None of them can be closed with fixture tests.

## Blocking

**1. Data-only edits likely fail permanently for original photos.**
- **What happens:** `nova_pending_edit_commit` checks every document in `p_documents` against `client/source/type-<sha256>.(jpg|png)`, including photos the user kept. The handler's legacy check (`[a-zA-Z0-9-]{1,128}\.(jpg|jpeg|png)`) shows that original paths may not be content-addressed. If they aren't, every email, city or name edit that keeps an original photo fails with `EDIT_INVALID_PHOTO_PATH`. The user gets a 422 and a "retry" message, and every retry fails the same way.
- **Smallest fix:** only require the content-addressed pattern for documents that differ from `v_ctx->'documents'`. Kept documents should only need to equal the current row.
- **Two related checks in the same spot:**
  - The handler requires JPEG bytes on every photo whenever review is needed, so a PNG original blocks any name change.
  - `old.bytes` relies on `tamano_bytes`, `sha256` and `mime` never being null on older rows.
- **Evidence needed:** a read-only aggregate on the in-scope sources: how many rows don't match the strict pattern, and how many have a null `tamano_bytes`, `sha256` or `mime`.

**2. Retrying a photo depends on Supabase Storage's duplicate status.**
- **What happens:** the "update pending items, keep my photos" flow re-uploads the same content-addressed path. The code only accepts `409` as "already exists." Supabase Storage has historically answered a duplicate with HTTP `400` and a body of `statusCode: "409"`. If the current version still does that, every retry after `EDIT_CHANGED` or a lost commit fails with `EDIT_UPLOAD_UNCONFIRMED`.
- **Fix:** check against current Storage documentation, as CLAUDE.md §4 requires. Or, more simply, on any non-OK upload, read the object back and compare its hash.

**3. Reconciliation has no rate limit, so Andrea can be flooded.**
- **What happens:** each commit moves the case to `waiting`. Reconciliation then moves it to `review`, and `v_previous_state is distinct` always inserts an `andrea` notification. Data-only edits bypass `NOVA_QUALITY_LIMIT`, and one OTP under 30 minutes old can open unlimited contexts. A verified customer can toggle their email and send Andrea an alert on every edit.
- **Fix:** apply the existing limit, keyed by source, to every commit (one line), not just to AI review.

**4. Routing and CORS are untested.**
- **What happens:** the build inserts `respond(await novaPendingEditRoute(request,env22222))`. `node --check` does not catch an undefined identifier, and the 12 handler tests call the handler directly.
- **Also unverified:**
  - Whether `respond` adds the same CORS headers as the neighbouring routes.
  - Whether OPTIONS preflight is handled before this line; the route returns 405 for non-POST requests.
  - Whether `ALLOWED_ORIGIN` matches the form's origin.
- **Evidence needed:** one test through the worker's real `fetch` entry, plus the pending UI tests passing in a browser.

**5. A corrected name never reaches the outbox or downstream systems. This needs an explicit decision from Oscar (CLAUDE.md §1).**
- **What happens:** `kora_nova_snapshot` still reads `kora_nova_sources.registration`, which is unchanged. On a first dispatch after an edit, the corrected photos (checked against the new name) go out with the old name. On an existing outbox, both the old name and the old photos stay.
- **Decision needed:** this may be intended, given immutable intake. But the request was to edit the name, so the downstream mismatch has to be accepted explicitly or fixed.

## Must confirm (not blocking if confirmed)

- **Who calls `kora_nova_finalize`.** Its `IF` subqueries are permission-checked when the executor starts, whatever the short-circuit. Every caller, not just `service_role`, needs USAGE on `kora_private` and SELECT on `nova_pending_edits`. Otherwise finalize breaks for all registrations, including ones with no edits. The migration grants neither the schema USAGE nor the table SELECT beyond `service_role`, so confirm the existing schema grants.
- **Deploy order.** The migration must go in before the nova worker, because `source()` now calls `nova_pending_edit_effective` unconditionally. Also confirm the nova worker's `rpc` has no allowlist; the build only extends the clientes worker's Set.
- **Editor shown during `pending_documents`.** The edit writes documents but never calls finalize, and it competes with the missing-photo recovery path. Either hide the editor in that status or show that a cron finalizes and reconciles those sources.
- **The `refreshPending` path.** Show that cron picks up `waiting`/`customer_correction_pending` cases, so a failed service-binding call can't leave a case stuck.
- **Possible deadlock in commit.** Commit holds the source lock, then takes the photo lock. If the automatic photo pipeline takes the photo lock and then finalize (source lock), PostgreSQL aborts one of them. That fails safely, but confirm the order or document it as retryable.

## Minor

- **Copy mismatch.** The photo text mentions «Corregir datos o fotos de esta solicitud», but that button is suppressed exactly when photo items are pending (only the per-photo buttons show).
- **Invalid base64 gets the wrong code.** Base64 that passes the regex but fails `atob` maps to 503 instead of 422.
- **Spurious edits.** Comparing untrimmed `''` with `null` can make a "no changes" form save an edit, or trigger AI review over whitespace in the name.
- **Stale notices.** Queued notifications from the earlier revision may still send after the case drops to `waiting`. Confirm the dispatcher gates on revision.
- **Missing photo types.** For photo items whose type isn't frente/reverso/selfie, the management link now disappears with nothing replacing it.

Fix items 1–3 (each a small change), provide the evidence for 4 and the confirmation list, and get Oscar's explicit decision on 5. After that I'd expect to approve.
