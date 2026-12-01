# Verdict: REJECTED

Most of the five prior issues are closed in the pasted code and tests. One gate is still open: none of the changes to the NOVA worker has been run anywhere. Every NOVA decision now depends on that code, so this blocks approval. The fix is a fixture-level test. No real clients or production data are needed.

## Blocker 1 — The NOVA changes are only syntax-checked, and they can stop every retail decision

`build.py` changes `candidate/nova/index.mjs` in four places:
- it adds an edit overlay inside `source()`;
- it adds `editVersion` to the summary;
- it adds a `recoverQueries` option to `reconcileOne`;
- it appends `edit-reconcile.js`.

The only check on that file is `node --check`, which does not catch missing names. The 27 JavaScript tests cover clientes only. `native-receipt.json` covers SQL only.

Specific risks that `node --check` cannot rule out:

1. **The overlay in `source()` can break every request.** It calls `rpc(env,"nova_pending_edit_effective",{p_source:id},{signal})`. Nothing pasted shows that `signal` exists in that function, or that `rpc` accepts a fourth argument. If either is wrong, every call to `source()` fails. That covers all sources, not only edited ones: case summaries, reconciliation and the cron would all stop. The closure note says "NOVA rpc does not allowlist", but nothing executes that path.
2. **`nova_retail_save` now refuses any summary without the right `editVersion`.** It raises `EDIT_EVIDENCE_CHANGED` whenever `p_summary->>'editVersion'` differs from the current effective version. The build checks that exactly one summary literal was patched. It does not show that every caller of `nova_retail_save` passes a summary built that way. Possible other callers include consent revocation, renewal, delivery re-query completion and any path that copies or merges an existing summary. If one of them builds its summary differently, it will fail after the first edit. That case would then be stuck in `waiting` for good, and the cron would retry it forever.
3. **The reconcile route may fail on every call.** `edit-reconcile.js` uses `retail.rpc`, `retail.reconcileOne` and `nova_entry_default.fetch`. Nothing shows that `retail` is defined at the end of the bundle, or that the default export is a plain object that can be patched. If `retail` is undefined, the `try` returns 503 every time. The user then always sees `refreshPending`, and nothing reports a fault. The cron would still pick the case up, but the endpoint would be dead without anyone noticing.

**What would close it:** a test of the candidate NOVA module like `entry.test.mjs`: VM modules, a shim for `cloudflare:workers`, and fake RPC/fetch. It should show that:
- (a) `source()` returns the overlaid name and `editVersion` with no edit and with one edit;
- (b) every call to `nova_retail_save` in the module sends an `editVersion` equal to the effective version (list the call sites);
- (c) `/internal/retail-edit-reconcile` returns 401 with a bad token, 409 when the version is stale, and 200 calling `reconcileOne(...,{recoverQueries:false})` when the version matches;
- (d) requests not sent to `/internal/retail-edit-reconcile` still reach the original handler unchanged.

## Non-blocking issues (fix or accept explicitly)

- **Repeated edits can trigger repeated notices to Andrea.** Each edit moves the case to `waiting`. Reconciliation then moves it back to `review`, and that inserts a new Andrea notification. Edits are limited per minute (`'edit:'+sourceId`), but there is no total limit per source. A verified customer can therefore cause many notices within the 30-minute OTP window. Stale revisions are gated when dispatched, which reduces this but does not prevent it. A cap on edits per source, or a cooldown before a re-notice, would remove the issue.
- **Legacy data can block edits with a misleading message.** Every edit checks that all three documents exist in `storage.objects` and have a MIME type of exactly `image/jpeg` or `image/png`. The production evidence covers missing metadata, not those values. A legacy row with `image/jpg`, or with a missing object, would block all edits for that request. The customer would see "Selecciona imágenes válidas" or a generic 503, which is misleading.
- **The rate-limit key is not the one the closure note describes.** Item 3 says edits share the "existing source keyed quality limiter". The code uses a new key namespace, `edit:<source>`, so edits do not share the registration quality budget. Either correct the wording or share the key.
- **The browser check is not in the evidence.** The local browser run described in closure item 4 is not in what was pasted, so I did not count it. That is fine, because the unit and entry tests cover the same behaviour.

## Verified as acceptable

- **Locks:** the order is customer → source → case row → photo lock → photo row. This is compatible with `nova_retail_save`, `nova_retail_review` and `kora_nova_finalize`, and the photo writers take only the photo lock. Concurrency evidence covers a decision racing an edit in both directions, and a stale first authorization racing a pre-intake edit.
- **Stale decisions:** a decision computed before an edit is rejected under the customer lock (`EDIT_EVIDENCE_CHANGED`), so it cannot overwrite the edit.
- **Edits close correctly:** editing closes on the first authorization or rejection event, delivery, or an automatic rejection, including the 15-day rejection cooldown. Later re-queries do not reopen it.
- **Verification:** the OTP is tied to the same cédula, phone and store link, must be 30 minutes old or less, and is re-checked inside the commit. The edit token is limited by its purpose and by the parent session's expiry. Old sessions fall back to the original OTP, which goes through the same check in the database.
- **Photo evidence:** paths for new photos are content-addressed and scoped to the client and source. A failed upload is accepted only after the stored bytes and hash are confirmed. Old objects are kept. Unchanged descriptors must match exactly, so legacy paths are preserved.
- **Name changes:** any change to the name or photos requires fresh AI approval with the immutable cédula and the new name. It also requires consent tied to the original OTP, the subject and the photo hashes, recorded within the last 15 minutes. Data-only edits keep the existing review.
- **Idempotency:** the edit-session nonce plus the input hash protect retries. The receipt check runs before any AI call or upload. Conflicts return 409.
- **Outbox snapshot:** only document pointers that match the latest audited edit are mapped back to the original documents. Any change outside the audit trail, or to other fields, still returns `source_changed`.
- **Grants:** only `service_role` can execute the new RPCs. The audit table allows only SELECT and INSERT, has RLS on, and an immutability trigger. `anon` and `authenticated` have explicit REVOKEs on everything new.

Once Blocker 1 is closed by an executed NOVA module test as described, and nothing new turns up, I would expect to approve.
