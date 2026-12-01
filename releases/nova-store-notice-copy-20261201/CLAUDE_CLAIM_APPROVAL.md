# Verdict: APPROVED, conditional on two pre-apply checks

The SQL is correct as written. I found no blocking defects in the function itself. Two assumptions are only asserted, and the test cannot prove them, so verify both against production before applying.

## Pre-apply checks

**1. Audience domain.** The new predicate is a closed whitelist: `audience='store' OR audience='andrea'`. Any other audience value now becomes permanently unclaimable. Before, every audience was claimable. Run:
```sql
select audience, state, count(*) from public.nova_retail_notifications group by 1,2;
```
Also check for a CHECK constraint or enum on `audience`, and confirm the producer only emits `'store'` and `'andrea'`. If a third value exists, such as an advisor or other audience, it would silently starve. That is the exact failure this fix is meant to remove.

**2. The sender's store-contact lookup matches the predicate exactly.** The test assumes `store_contacts.store_code` is unique and that the only routing condition is `recipient ~ '^573[0-9]{9}$'`. Confirm against the current sender code and the real table:
- Is there an `active`, `enabled`, `deleted_at` or similar column the sender filters on?
- Is the regex identical, including anchors and the `573` prefix?
- Does the sender require exactly one contact per store?

If any of these differ, a row can be claimed and still fail as CONTACT_REQUIRED. That would not be a regression, but the fix would be incomplete. In the other direction, a sender-valid row could become unclaimable.

## Verified by reading the SQL

- **Correlation:** inside the store `EXISTS`, `nova_retail_notifications.source_id` resolves to the outer, unaliased FROM item. The inner range variables are `eligible_case` and `contact`, so there is no shadowing. This works with `search_path=''` because it is a range-variable qualifier, not a relation lookup. In the reviewer subqueries, the unqualified `recipient` and `can_review` resolve to `nova_retail_reviewers` first.
- **Locking:** `FOR UPDATE SKIP LOCKED` locks only the outer FROM item. The `count(*)` sits in a scalar subquery, not at the locked query level, so the "FOR UPDATE with aggregate" error cannot occur. Re-evaluation of the predicate under concurrent updates is fine.
- **Unchanged logic:** the stale→uncertain update, the revision cancellation, `attempts<5`, `next_attempt_at`, `order by created_at`, the strict case fetch, the revision re-check, and the claim update and return shape are byte-identical to the original.
- **Unroutable rows:** they are not touched. Their `attempts` stop increasing, and they become eligible automatically once a contact exists. Test checks 3–5 cover this.
- **Function properties:** `CREATE OR REPLACE` keeps the owner and ACL. The new definition repeats `SET search_path TO ''` and stays SECURITY INVOKER and VOLATILE by default, matching the original. The signature is unchanged, so there is no PostgREST or overload drift.
- **Test fidelity:** the harness changes only the schema qualifier (`public` → `pg_temp`). The predicate is otherwise verbatim, so it tests the logic but not production name resolution or the two items above.

## Non-blocking notes

- **Test gaps:** there is no case for reviewer count >1, for a non-matching recipient format, or for `state='failed'` rows. Adding them would be cheap, but they are not required.
- **Drift risk:** because the root migration baseline stays at the old definition, any rebuild or replay from migrations reverts this fix. Track a follow-up to fold it into the baseline.
- **Monitoring:** unroutable rows now sit queued indefinitely instead of exhausting retries. Make sure something surfaces "queued with no contact" so they don't go unnoticed.
- **Post-apply verification:** compare `pg_get_functiondef` to `claim-routable-v2.sql`, plus `proowner`, `proacl`, `prosecdef=false`, and `proconfig={search_path=""}`. Then confirm the 2 valid-recipient notices move to `sending`/sent on the next tick.

If both pre-apply checks match, apply as planned.
