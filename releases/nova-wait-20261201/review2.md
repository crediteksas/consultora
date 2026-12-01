# Peer review: `waitReference` reference wait extension

**Verdict: no blockers. I'd approve, with the non-blocking items below.**

## The prior blocker is resolved

In `referenceProgress2`, the `waitUntil` check comes after every terminal or substantive check:

1. `contactDeclined` or `refusedToAnswer` → replace.
2. Family/personal relationship mismatch → replace.
3. `knowsCustomer === false` or `contradictory` → review.
4. `responded` → approved or review.
5. `deliveryFailed` → replace.
6. Only then: an active wait → waiting.

So a wait can only hold back a `response_timeout`. It can't hide a decline, a contradiction or a late answer. The "late acceptance" regression test (future wait plus `responded: true` gives `approved`) checks exactly this.

## Authorization and scope look right

- `assertScope` runs before the action, and `waitReference` is in the consent-current list.
- Terminal states (`authorized`, `rejected`) and `delivered_at` are refused.
- The reference must match both `id` and `type`. Its current reason must be `response_timeout`, and `!waitUsed` is required.
- Nothing is written to the customer. The only write is a case event, followed by reconcile with `recoverQueries: false`.
- In `evidence`, `waitUsed` is set as soon as any event exists, even if `until` fails validation. That fails closed. The bound `at < until ≤ at + 610s` stops a forged or malformed event from granting a long wait.
- When the extension expires, the reference falls back to `replace / response_timeout`, and `canWait` is then false. That gives exactly one wait.

## Non-blocking items

1. **Concurrent double click.** Two simultaneous requests can both see `waitUsed = false` and insert two events. This is harmless in practice: `waits.find` sorted by `at asc` picks the first one, and both are capped at 10 minutes. The audit log just gets a duplicate row. A partial unique index on `(source_id, payload->>reference)` where `action = 'reference_wait_extended'` would close it. That's optional.
2. **The wait doesn't carry over to a replacement.** Waits are keyed by reference id, so a replacement reference gets its own wait. That's probably intended, but please confirm it's the policy.
3. **Test gaps.** None of these affect correctness today; they protect the ordering against future edits.
   - A future wait combined with each of `contactDeclined`, `contradictory`, `knowsCustomer: false` and `deliveryFailed` should still give replace or review, not waiting.
   - An expired wait should give `replace` with `canWait: false`.
   - The `evidence` projection (the `waitUsed` flag and the `until` bound check) isn't covered, because the vm tests only slice `referenceProgress2` and the action handler. One fixture test with an out-of-bounds `until` would cover it.
   - The vm context injects `timestamp: Date.parse`. Check that the real `timestamp` behaves the same for `null` and `undefined` (expected: NaN, not a throw).
4. **Scope of the second test file.** The pending-edit tests (`editVersion`, `retail-edit-reconcile`) are a separate change from the wait. Under rule 3 they should go in separate commits.
5. **Possible fingerprint churn (please check).** `summary` now always contains `editVersion: null`. That changes `JSON.stringify` for every case, so every existing case gets a new fingerprint. If reconcile saves or bumps the revision when the fingerprint changes, deploying this will re-save every open case, and possibly re-trigger notices. Either check that `nova_retail_save` doesn't produce side effects on a pure revision bump, or only add the key when an edit version exists (`...(s.editVersion ? { editVersion: s.editVersion } : {})`). If an earlier release already added this, ignore the item.
