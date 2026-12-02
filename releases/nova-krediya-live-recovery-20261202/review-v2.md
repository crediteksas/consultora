# Not approved: one blocker remains

I reviewed only the diff, files and log you pasted. I didn't run the tests or check the repo copies.

## B1 is fixed for the case it targeted

- **Status check:** with reason `RECOVERY_JOURNAL_REQUIRES_REVIEW`, `status()` now opens the journal and closes it in `finally`. It advertises recovery only for the greeting or document stage. If the journal can't be read, it fails closed through the outer `catch{}`.
- **Resume:** a history-stage journal fails with `UNSUPPORTED_RECOVERY_JOURNAL_STAGE`. That reason isn't in `knownFailure()`, so `expiredRestart()` is false afterwards. Nothing loops through the expired branch.
- **Test:** the new regression covers this, with no RPC and no send.

## Blocker

**B1′. The same endless loop is still reachable through `pendingRestart`.**

In `status()`, the journal check runs only when `reviewReason==='RECOVERY_JOURNAL_REQUIRES_REVIEW'`. The `pendingRestart(job)&&restartTries<3` branch never checks the stage once the reason is anything else, including the new `UNSUPPORTED_RECOVERY_JOURNAL_STAGE`.

Here is the sequence:
1. A greeting or document restart succeeds and sets `restartPending`. It is cleared only on a confirmed result.
2. The renewed conversation reaches the statement or history menu, then fails, for example with `BROWSER_READ_INCOMING_FAILED`. The journal is now history-stage and the lease is current.
3. `status()` reports `pendingRestart` with `restartTries=1`, so `automaticRecoveryAllowed=true`.
4. `resume()` takes the `restartableJob&&pendingRestart` branch first. `restartExpiredConversation()` fails with `UNSUPPORTED_RECOVERY_JOURNAL_STAGE` before `restartTries++`.
5. `status()` again reports `automaticRecoveryAllowed=true`, because the reason no longer triggers the journal check. This repeats forever.

Nothing is sent and no RPC is made, so it's harmless for data. But it breaks the property the new test name claims. The baseline already had this loop under the old reason, so it isn't a regression from this candidate. It is the same class of problem as the original B1, though, so the fix isn't complete.

Smallest fix (either one):
- In `status()`, check the journal stage whenever a restart would be advertised, not just for one reason string. Or simply never advertise when `reviewReason==='UNSUPPORTED_RECOVERY_JOURNAL_STAGE'`.
- Or make `restartExpiredConversation()` clear or stop honouring `restartPending` when the stage is unsupported. This is less simple.

Add a test: set `previous.restartPending` to match a current-lease job, use a history-stage journal and any known reason. It must show `automaticRecoveryAllowed=false` before and after `resume()`, with no RPC and no send.

## Not blocking

1. **The real journal test may not match production.** The new test writes greeting pairs back to back. If `runner.begin()` or `resumeGreeting()` writes a `reservation_received` (`await_prompt`) marker before the resent greeting, the leading-pair count stops at the marker. Document recovery after a greeting retry would then be refused (`GREETING_ONLY_JOURNAL_REQUIRED`). That fails closed, but the feature wouldn't work. Check `pilot-runner.mjs`. Better still, build that test from journal entries written by a real runner instead of a hand-written list.
2. **The saved-completion path changed behaviour.** It now sets `freshGreetingRequired=true`, so the next `tick()` passes `abandonExpiredGreeting:true` to `baseline`. That's consistent with the Salir reset, but it's a change outside the `savedReset` proof itself. Mention it in the commit or release note.
3. **Current-lease welcome-only wait.** This is acknowledged as intentional. Nothing more to add.

Once B1′ is fixed and its test passes, this looks approvable from the diff alone.
