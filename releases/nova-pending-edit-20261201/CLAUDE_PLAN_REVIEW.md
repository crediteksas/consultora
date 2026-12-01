# REJECTED

The overall direction is sound: an audited, service-role RPC with CAS checks and the customer advisory lock, edits locked once a case is terminal, no provider or reference re-sends, and selected files kept on errors. I found six gaps the plan needs to close before implementation. Each one either lets old evidence be authorized after an edit or leaves a case in an undefined state.

## Blockers

**1. The plan doesn't say where photo revalidation results are stored, or that they commit with the document pointer.**
- `evidence()` takes photo status from `nova_retail_photo_reviews` keyed by `otp_id=s.otp_id`, which is the source's OTP. A photo only counts if `quality.hashes[type] === documents.sha256`.
- If the RPC moves the `documentos_solicitud` pointer without rewriting that row in the same transaction, two things go wrong:
  - A concurrent or later reconcile sees `manual_pending`, which sends the case to Andrea.
  - Or it sees old results for a new hash.
- The plan must specify that the edit RPC atomically rewrites `results`, `hashes` and `failures` on the source-OTP review row for all revalidated types.
  - The previous values must be kept in the append-only audit.
  - Seeding from the fresh OTP (`kora_nova_retail_seed_photos`) must not split the review across two `otp_id` rows.
- It must also define how `failures` behaves across edits, because it feeds `attempts`.

**2. Manual and terminal writers outside `nova_retail_save` are not covered.**
- "Reject authorized/rejected/delivered including race" only holds if every terminal writer takes the same customer advisory lock, then the case row `FOR UPDATE`, then checks revision or editVersion. That means Andrea's manual authorize/reject, delivery marking and renewal.
- Clearing the manual decision isn't enough. If Andrea's review UI loaded before the edit and she submits authorize afterwards, she approves evidence she never saw. Her decision RPC needs a CAS on `revision`/`editVersion`.
- The plan should list each terminal writer and its lock order. That order must match `nova_retail_save`: advisory lock → case row → notifications.

**3. The stale-reconcile guard is not precise enough.**
- `nova_retail_save` reads `s` and `nova_retail_consent_current` before it calls `pg_advisory_xact_lock`. The latest edit version must be read after the lock is acquired, not taken from the pre-lock `s`.
- The fingerprint short-circuit at the top of the function must not return before the editVersion check runs.
- Every caller of `source()`/`evidence()` must use the effective registration RPC, or its summary will lack the current editVersion and be rejected on every run. That covers the cron reconcile, delivery, the status page and the new endpoint.
- The plan must say how a stale rejection is surfaced: a retryable error code, not something that aborts the cron batch.
- Every path that writes a case must carry `editVersion` in the summary, or `nova_retail_save` will reject it.

**4. The edit token needs real domain separation.**
- `REGISTRATION_SIGNING_SECRET` already signs `registro`/`documentos` sessions, and `isSessionPayload2` is a purpose allow-list on a shared key.
- The edit token should be signed with a derived key (for example, HMAC of the secret with the label `"nova-edit-v1"`), and parsed with its own strict schema containing `sourceId`, `clientId`, `enlaceId`, `otpId`, `nonce` and `exp`.
- Then a `documentos` or `registro` token cannot be accepted as an edit token, and an edit token cannot be accepted as either of those, even if purposes are added to the allow-list later.
- The existing `resumeRetailRegistration` currently signs `documentos_session` without `otpId`. The plan says this changes. Every verifier of that session must keep working when the token carries `otpId`, and when it doesn't (sessions issued before the change).

**5. Notifications for a superseded revision are not handled.**
- When the edit sets the case to `waiting`, existing `andrea`/`store` rows in `nova_retail_notifications` that are `queued`/`failed`/`sending` for the old revision will still be delivered, with stale content.
- The edit RPC, holding the same notification row locks as the save, needs to supersede or cancel them and record that in the audit. Alternatively, the sender must drop any notification whose revision is not current.

**6. The base snapshot for the CAS is undefined.**
- If the base is `nova_retail_cases.revision`, ordinary reconciles bump it constantly (reference replies, platform jobs). Users will hit spurious 409s in a loop.
- The CAS should cover the user-visible edit base: `editVersion` plus the hashes of the current registration and documents. Revision changes that don't touch editable data should not conflict.
- The RPC must also handle the case where no `nova_retail_cases` row exists yet.

## Non-blocking (address in the implementation)

- **Edit cap:** limit edits per source per window. Without one, each AI rerun and each state change to `waiting` and back to `review` creates Andrea noise and model cost.
- **OTP checks at commit:** check the fresh OTP's `cedula`/`celular` against the source client's anchors, not only against the session claims.
- **Timing:** the 28 s AI deadline can push a commit past the 30-minute OTP window. Return the exact "session expired, files kept" error and confirm the panel rebinds without losing the selected files.
- **Storage:** content-hash objects uploaded before commit should go to a private, source-scoped path. Orphans left by failed commits should be documented as retained, not cleaned up.
