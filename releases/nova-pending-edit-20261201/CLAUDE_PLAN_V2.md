# REJECTED

The plan is close. Most of the six earlier blockers are resolved. The writer definitions you pasted show three problems that are still open. Each one needs a small, specific fix.

## Blocker 1 — `nova_retail_request_queries` can reopen an authorized case for editing

`nova_retail_request_queries` accepts any case that has not been delivered and was not rejected in the last 15 days, and that includes `state='authorized'`. It then sets the state to `'waiting'`. Your edit gate only checks the current state ("reject authorized/rejected/delivered"). So this sequence passes it:

authorized → renewal or delivery requery (`delivery_requested=true`) → `waiting` → customer edits name or photos → reconcile runs on the edited evidence → `confirm_delivery`

The result is a case authorized under one name and photo set, then delivered under another. That breaks "editing only before authorized/rejected". It is also a path around the manual decision, which an edit "clears".

**Fix:** under the row lock, reject the edit when the case has ever been authorized or rejected. Use whatever durable marker exists: `valid_until`/`renewed_at` not null, `delivery_requested`, a past `review_approve`/`review_reject` event, or `rejected_at` not null even outside the cooldown. Add a test: authorized → `request_queries(delivery=true)` → edit must return 409.

## Blocker 2 — `kora_nova_finalize` and the edit commit don't coordinate, and the snapshot rule is undefined

- **Locks:** `kora_nova_finalize` serializes on `kora-nova-source:<id>`, not on the customer lock. The plan says the customer lock prevents races before intake, but finalize never takes that lock. An edit that moves a document pointer can commit in the middle of `kora_nova_snapshot`. **Fix:** the edit RPC takes the customer lock and then the source lock, in that order everywhere. Finalize keeps only the source lock, so no lock cycle is possible.
- **No outbox yet:** if the edit commits before any outbox row exists, "original snapshot construction still runs" reads the current pointers. The provider snapshot would then contain the corrected photos, which is not the original intake. Choose one rule explicitly:
  - the snapshot always resolves the pre-edit pointers from the audit, or
  - corrected evidence goes out in the first and only dispatch.
  
  Then test that rule.
- **Outbox already exists:** "reuse the existing receipt after a verified audited edit" must not mean "skip the comparison whenever an audit row exists". That would hide any real `source_changed` after an edit. **Fix:** compare the current snapshot with the outbox snapshot after reverting only the audited whitelist differences (document pointers and edited fields), using the audit's before-values. Any remaining difference still returns `source_changed`. Test a non-whitelisted change that happens after an edit.

## Blocker 3 — the `editVersion` check in `nova_retail_save` misses the case-creation path

The check is specified as running "after customer lock and case row lock". When no case exists yet, there is no row to lock, so a reconcile that read its source before a pre-intake edit could insert a new case carrying the stale `editVersion`.

**Fix:** under the customer lock, run the latest-audit comparison on both the insert and the update path, before any write and before the fingerprint early return. Two related requirements:
- "Latest audit ID" must come from a monotonic per-source sequence, such as a bigint identity column ordered by id. A UUID has no "latest".
- `editVersion = null` must match only when no audit row exists.

Add a test: read source → edit commits with no case present → `save` must fail with `EDIT_EVIDENCE_CHANGED`.

## Conditions for approval (not blockers, but they must be in the implementation)

- **Grants:** new functions in `public` get `EXECUTE` for `PUBLIC` by default, and Supabase's default privileges also grant it to `anon` and `authenticated`. Add an explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated`. Enable RLS on the audit table with no policies and no grants. The ACL test should assert the exact `{postgres=X,service_role=X}` shape you see on the current writers.
- **Lock order in the three existing writers:** read the case's `cliente_id` first. It must be immutable, so assert or document that. Then take the advisory lock, check consent, and only then `SELECT ... FOR UPDATE`. Use the same lock-key derivation as `nova_retail_save`.
- **AI cost:** cap revalidation attempts per source or OTP per window, so repeated photo edits can't run the model without limit. Retaining the selected files already handles the user-experience side.

Once blockers 1–3 are fixed and their tests are listed, send the exact SQL and handler diff and I'll review it.
