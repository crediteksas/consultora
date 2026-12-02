# Not approved: one blocker

I didn't check this against the repo files, because this session has no file or shell access. The review covers only the diff, tests and log you pasted.

The bounds you asked for hold. The parts of your description I could verify match the code:
- **Restart RPC:** the restart call is unchanged and still decides. The source, consent, held channel, lease and attempt checks run on both sides of renewal.
- **Proof checks:** the greeting check is read-only and runs both before renewal and again after it. Mixing any document or name into the journal, or any provider message other than the welcome or document prompt, fails closed. There is no path that resends a document or name.
- **Saved reset:** `savedReset:true` is passed only in the branch where `completion_lease_id` matches the lease and the status is observed or unavailable. The driver also needs `Salir` as the last own message, followed by exactly the welcome and a new document prompt, within 2 hours.
- **Journal:** at most three confirmed greetings and two recovery markers. A greeting whose send wasn't confirmed (odd/even mismatch) is rejected.
- **Manifest:** `·` → `\u00b7` is the same JSON string, and the version bump is fine.
- **Commercial menu:** the extended menu still maps to `YABOT_COMMERCIAL_MENU_NO_ACCOUNT_STATEMENT`.
- No cloud, SQL or financial-rule changes, and no automatic certificate or email submissions.

## Blocker

**B1. Adding `RECOVERY_JOURNAL_REQUIRES_REVIEW` to `knownFailure()` turns "needs review" cases into an endless automatic retry loop.**

`status()` reports `automaticRecoveryAllowed=true` for any job where `expiredRestart(job)` is true, without reading the journal first. `restartExpiredConversation` then fails with the same reason, because a history, name or other journal is neither greeting nor document. It fails before `restartTries++`, so no retry budget is used up.

Result: a case that previously stayed in manual review now advertises automatic recovery forever. Each resume fails again without sending anything, so it isn't a data risk. But it breaks the "bounded, review-required" rule, and the operator never sees a clean review state.

Smallest fix (either one):
- only count that reason as a known failure when the journal stage is greeting, for example by saving the stage alongside the reason; or
- in `status()`, only report automatic recovery for that reason when the journal stage is greeting or document.

Add a test: an expired job whose reason is `RECOVERY_JOURNAL_REQUIRES_REVIEW` and whose journal is history-stage must report `automaticRecoveryAllowed=false`.

## Not blocking, but check before deploying

1. **Current-lease path changed behaviour too.** `recoverGreeting` now accepts a welcome with no document prompt after it. The current-lease branch, which the diff doesn't touch, always calls `resumeGreeting` and ignores `promptPending`. A welcome-only state used to fail closed there; now it waits for a prompt until the deadline. That's safe (nothing is sent without a prompt), but it's a side effect. Either note it or make that branch fail closed when `promptPending===false`.
2. **`recoverExpiredGreeting` depends on the journal check, which is now looser.** It goes through `openPilotJournal`, which now accepts up to three greetings plus markers. Confirm against the real file that the `SESSION_EXPIRED` / `EXPIRED_GREETING_RELEASED` path can't misread a multi-greeting journal.
3. **`recoverGreeting` isn't tied to the job's time.** Unlike `recoverName`'s exclusive proof, it isn't checked against `job.created_at`. It relies on the held channel plus the 2-hour window. That's acceptable given the journal proof, but it's weaker than the document path.
4. **Tests that are missing:**
   - Driver: `recoverGreeting` with a pending prompt should return `promptPending:true`.
   - Driver: `recoverGreeting` should reject a welcome older than 2 hours (`PROMPT_TOO_OLD`).
   - Engine: run the `begin()` path against the real driver's incoming read. The old welcome isn't in `firstSeen`, so confirm the runner tolerates seeing the old welcome, the new welcome and the prompt.
   - Engine: a test using a real journal rather than the mocked `record`, proving the resent greeting pair keeps the journal valid.

Once B1 is fixed and its test passes, this looks approvable from the diff alone.
