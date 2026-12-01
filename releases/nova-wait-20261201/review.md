**REJECTED**

Blocking issue:

1. **The wait check returns too early in `referenceProgress2`.** The new line goes just before `const delivered = …`, so it runs before any response is evaluated. If a reference answers during the 10 extra minutes, the status stays `waiting` until the extension ends. That holds up a late acceptance and hides a late rejection, such as a family reference who reports being a friend. The test named "normal and late acceptance unaffected" never sets `waitUntil`, so it doesn't cover this. Move the check after the response and terminal handling, just before the point where `response_timeout` is returned. Add a test with `waitUntil` in the future plus `responded:true` that expects `approved`.

Unverified from the patch alone, so confirm against the real file before resubmitting:

2. **Where the `waits` code lands.** The `waits` query goes before `const referenceEvidence = []`, but the loop that sets `waitUsed` and `waitUntil` goes before `const existing = caseRows[0]`. If those are in different functions, `waits` or `referenceEvidence` is out of scope and the code throws. It also uses `id`; check that `id` exists in that function and isn't only `s.id`. If `waitUsed` never reaches what `evidence()` returns, a second extension becomes possible once the first one ends.
3. **`e` in the `canWait` mapping.** The two `replace_reference` sites now read `e.referenceEvidence`. If `e` isn't in scope at both, building the status throws.
4. **Variables in the client form.** The new line uses `known`, `p` and `section`. Check that all three exist at the `const checked` site.
5. **Who can request the extension.** The brief says the user asks for the extra 10 minutes. The patch only adds the button to the advisor portal (`retail_portal_default`), and the action records the advisor as the actor. The customer form only gets the unified replacement link. If the customer is meant to request it, this doesn't do that.
6. **No extra provider sends.** Confirm that `reconcileOne(..., {recoverQueries:false})` can't trigger a WhatsApp or provider send.

Test gaps: the evidence merge is never exercised, since the test sets `waitUntil` by hand. The "wrong reference" case is in the test name but not tested. Nothing checks that a wait older than about 610 seconds is ignored.
