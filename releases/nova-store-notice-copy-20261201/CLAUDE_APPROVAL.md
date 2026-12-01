**APPROVED**

I reviewed the pasted code and evidence only. I ran no tools and did not deploy anything.

**Previous rejection points, now resolved**

- **Sender test evidence:** `readText` is now sliced from the real compiled candidate instead of a stub. `bounded2` is presumably inside that same slice, since test 5 passes through `bounded2(r, 8192)`. The `db` mock returns only the columns in `select`, so test 5 would fail if the store query omitted `valid_until` or `delivered_at`.
- **Authorization copy:** "Puedes continuar" on the direct path requires all of these:
  - `c.state === 'authorized'`
  - `decision.state === 'authorized'`
  - `canProcess === true`
  - `Date.parse(valid_until) > at`

  An invalid or null `valid_until` gives `NaN > at === false`, so it falls through. `storeResult` uses the same boundary (`<= at` means expired), so the fallback always lands on "Necesita actualizar la validación". Test 7 covers all three variants.
- **Delivery:** Delivered cases are checked first and cannot produce another authorization message. Test 8 covers this.
- **`now`:** It is the existing `createRetailRuntime` closure parameter (default `Date.now`) and is called as `now()`, so the runtime contract is unchanged.
- **Length:** The reference is at most 126 characters (110 + `' · NOVA-'` + 8). The text is capped at 650 by the loop guard plus a final `clean`. Fixed body plus both maximums stays under the 1024-character body limit you cited.
- **Scope:** Test 6 proves that everything outside `sendNotices`, apart from the inserted helper, is byte-identical to the baseline, and that `clientes` is untouched. Inside the sender, recipient lookup and consent gates still run before any content is built. Commit scope is the new release directory only.

**Non-blocking observations (report separately, not in this commit)**

1. **Inconsistent decision row.** Suppose `state='authorized'`, `canProcess=true`, `valid_until` is in the future, but `decision.state !== 'authorized'`. The direct guard rejects it, but `storeResult` does not treat that as expired. The fallthrough then produces "Puedes continuar. Abre la solicitud para ver qué falta…". This matches what the store already sees in the record view, so it is not a new exposure. Still, the copy is contradictory, and the claim "checks decision.state" only fully holds on the direct path. If such rows can exist, add a test for them.
2. **Store name truncation.** `slice(0,110)` can split a surrogate pair, for example an emoji at position 110. Meta would then likely return a 4xx, and the notice would end as `failed`. This is rare and fails closed. `Array.from(...).slice` would avoid it.
3. **Lookup failures are final.** A transient failure on the `origenes` or case lookup ends the store notice as `failed`/`NOTICE_DETAILS_UNAVAILABLE`, not as retryable. This matches the Andrea path that was already approved, but store notices previously always sent generic text. It is worth watching after deployment.
4. **Promotional phrase in a utility template.** "¡Sigue vendiendo y ganando!" now travels as a parameter of `nova_aviso_ejecutivo_v1`. If that template is UTILITY, check Meta's current policy on promotional content in variables. I can't confirm it from here.
