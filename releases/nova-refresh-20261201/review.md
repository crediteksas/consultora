**REJECT.** The new branch might be correct, but I can't confirm from this excerpt that it does what you described. I only had the pasted text, with no file or tool access, so I couldn't open `commercialNextStep` or check the repo.

**What holds up**
- **Manual review is unchanged.** When `internalReview` is true, the Creditek validation item is already in `pending`. That makes `pending.length` greater than 0, so the new block is skipped and manual review still applies.
- **Technical and delayed cases still win.** They add items to `pending` first, so the automatic text never replaces them.
- **Non-`waiting` states behave as before.** With no pending items they still get "Validación pendiente de Creditek".
- **The two variables don't clash.** `state==='waiting'` and the `waiting` reference-notice variable are different things, and the `!waiting` check keeps them apart.

**Why I'm rejecting**
1. **The new action may be overwritten.** Two lines later, `if(!closed)Object.assign(action,commercialNextStep(pending,{running,technical,delayed}))` reassigns the action. Whether the user sees "Actualizando el resultado" from NOVA, a human owner, or something else depends entirely on what `commercialNextStep` does with a pending item whose owner is `'NOVA'`. If it builds owner, title and detail from scratch, the new `Object.assign` does nothing. If it maps unknown owners to Creditek, the claim "now says Actualizando, not human" is false. I need that function, or a test showing the final `nextAction`, before I can approve.
2. **"Automatic" doesn't check that anything is running.** The new branch keys only on `state==='waiting'` and ignores `running` and `querying`. If the state is `waiting` but no checks are pending or running, the store sees "Se actualiza automáticamente aquí" indefinitely. Before this change, that case escalated to Creditek. That is a change in meaning, not just in wording.
3. **Minor inconsistency.** If the authorization is revoked, the action switches to Creditek, but the NOVA "Actualizando el resultado" item stays in `pending`.

**To get an APPROVE, show me either:**
- `commercialNextStep` handling `owner:'NOVA'`, or a test confirming the final `nextAction` is the NOVA "Actualizando el resultado" text.
- Confirmation that `state==='waiting'` always means checks are running, or a `running` gate on the branch. Adding the gate would be a rule change, so that's your call.
