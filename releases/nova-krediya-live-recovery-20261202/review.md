# Approved

I reviewed only the diff, files and log you pasted. I didn't run the tests or check the repo copies.

## B1′ is fixed

- **Status check:** `status()` now opens and closes the journal whenever it would advertise a restart, for both the `pendingRestart` and `expiredRestart` paths. It advertises one only for the `greeting` or `document` stage, whatever the reason string is. If the journal can't be opened, the outer `catch{}` leaves the flag false, so it fails closed.
- **The loop is closed:** with a history-stage journal and a current lease, `resume()` takes the `pendingRestart` branch and fails with `UNSUPPORTED_RECOVERY_JOURNAL_STAGE` before any RPC. On the next call, `status()` checks the journal again and returns false. The current-lease branch can't re-advertise either way: before `resume()` it is excluded by `!pendingRestart(job)`, and after it the new reason isn't in its list.
- **Test:** the new regression checks `false` both before and after `resume()`, with no RPC and no send. That matches the case I described.

## Earlier notes are resolved

1. **Real journal test:** it now builds the journal from events the real runner writes through `journal.record`, and checks that the original log stays byte-identical. If the runner wrote nothing, the journal would classify as `greeting` and the test would fail, so the test really proves something. It also confirms there's no `reservation_received` marker on this path.
2. **Saved-completion path:** the `freshGreetingRequired=true` change is acknowledged. Put it in the commit or release note as you said.

## Not blocking: one note for the release note

A job with a `restartPending` that later fails in the history stage now stays in review for good. `restartPending` is never cleared on that failure, and `resume()` always takes the restart branch first. So the current-lease `recoverHistory` path can't run for that job, even when someone calls `resume()` by hand. This fails safe and behaves the same as the baseline, but someone has to resolve it by hand. Write that in the release note so the operator knows what to expect.

Nothing else blocks this from the diff. The authorization limits and the rules against financial actions, Worker changes and SQL look unchanged.
