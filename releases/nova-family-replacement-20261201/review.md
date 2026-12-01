# Verdict: APPROVED

I found no blockers. I reviewed only the text you provided and did not run anything.

## SQL change
- **The change is minimal.** It adds one variable, `family_is_not_family`, and inserts it into the `REVIEW_REQUIRED` and `WAIT_FOR_REFERENCE` predicates. Everything else is byte-identical to the baseline.
- **It mirrors the existing personal-is-family rule.** It requires all of the same things:
  - `status='completed'`
  - `outcome='response_collected'`
  - the dialogue's `contact_hash` equals the reference's `contact_hash`
  - `knows=true` and `contact_confirmed=true`, both as JSON booleans
  - the reference type, `family` in this case
- **Null and missing values fail closed.** A missing dialogue, a missing relationship, or an unlisted relationship such as `unknown` makes `coalesce(..., false)` return false. The function then raises `REVIEW_REQUIRED`, or `WAIT_FOR_REFERENCE` if the dialogue isn't completed.
- **`does_not_know` still goes to review.** That outcome can never also be `response_collected`, so the new rule can't let it through.
- **All the other protections are untouched:** `INVALID_REPLACEMENT` (same contact, customer's number, already-superseded reference), `OUT_OF_SCOPE` (source and store regex), `DUPLICATE_REFERENCE` and `CONTACT_DECLINED`. So are the supersede, stop and cancel steps and the insert. The new reference keeps `r.reference_type`, so it stays `family`.
- **Owner, ACL and security mode are unchanged.** `CREATE OR REPLACE` keeps the owner and grants. The baseline has no `SECURITY DEFINER`, and the candidate keeps it as INVOKER with `SET search_path TO ''`.

## Drift guard
- **It fails closed.** If the live definition doesn't match, the `DO` block raises before `CREATE OR REPLACE` runs. In a transactional migration runner, the whole file rolls back.
- **The baseline text ends with the right newline.** `$function$` is followed by a newline and then `$baseline$`. That matches the trailing newline that `pg_get_functiondef` adds.
- **The worst case is a refused deploy, not a bad change.** If AURA's live text differs at all (whitespace, CRLF, an extra `ALTER FUNCTION ... SET`), the migration aborts. Nothing is changed in that case.
- **The migration only targets AURA.** It sits under `aura-migrations/` and contains no KORA references.

## Tests
- **The baseline failure reproduces:** a completed family reference answered `coworker` raises `REVIEW_REQUIRED` before the fix.
- **The fix works:** after it, `friend`, `coworker` and `other` all succeed, and the new reference is type `family`.
- **The success cases don't sneak through the wait timeout.** The dispatch is only 1 minute old in the fixture, so those replacements pass because of the new rule and not the 10-minute timeout.
- **All 11 refusal checks pass:** confirmation, contact, source, store, invalid-hash, superseded and waiting cases. Each also confirms that no new row was inserted.
- **The count is right:** 1 + 3 + 1 + 11 = 16.

## Non-blocking gaps (worth adding, not required)
1. **The drift guard is never run by the tests.** `test.mjs` loads `baseline.sql` and `candidate.sql` directly and never runs the migration file. I'd add two cases:
   - Run the full migration after loading `baseline.sql`; it should pass.
   - Run it after a whitespace-altered baseline; it should raise `NOVA_REFERENCE_FUNCTION_DRIFT`.
2. **Nothing checks that `candidate.sql` matches the function body in the migration.** They look identical to me, but an assertion would make that certain.
3. **The new rule's type gate isn't tested.** A `personal` reference answered `coworker` should still raise `REVIEW_REQUIRED`, which proves the new branch only applies to `family` references.
4. **I can't confirm the relationship values** `('friend','coworker','other')` against the Worker code. Please check they are exactly the values the Worker stores in `answers.relationship`. A value outside that list fails closed into review, so it's safe, but those references would keep needing review.
