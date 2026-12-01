## Review: the change is correct, with one copy fix and one edge case

I didn't run anything. This review comes from reading the code you pasted.

### Trace for `waiting`, no pending items, no checks
1. `pending=[]`, `delayed`, `technical` and `internalReview` are all false, and `waiting=null`.
2. The automatic branch sets `action` to NOVA / "Actualizando el resultado" and adds the NOVA pending item.
3. `commercialNextStep` runs because `!closed`. It finds no store items, no refs and no Creditek or Andrea owners, so the result is **title "Validación en proceso", owner NOVA**.
4. Final detail:
   `Actualizando el resultado: NOVA está validando los cambios. Se actualiza automáticamente aquí. Responsable: NOVA. El estado se actualiza automáticamente. No vuelvas a registrar al cliente.`

All 3 tests pass on this trace. `review` resolves to "Creditek debe completar la validación" with owner Creditek, and `authorized` is closed, so it keeps "Puedes continuar".

### Delayed and technical take precedence ✅
A delayed or technical check adds a pending item before the automatic branch runs, so `!pending.length` is false. Those cases never reach the NOVA item, and the "more than 2 minutes" path stays the same. Reference waiting also skips the branch (`!waiting`).

### Issues

**1. The copy says "updates automatically" twice.** The item detail has "Se actualiza automáticamente aquí." and `commercialNextStep` always adds "El estado se actualiza automáticamente." Suggested item detail: `'NOVA está validando los cambios.'` That leaves one automatic-update sentence, from the suffix. The label "Actualizando el resultado" still shows up as a prefix in the detail. If you don't want that wording visible, rename the label to "Validación en proceso".

**2. The `Object.assign(action, {owner:'NOVA', title:'Actualizando el resultado', ...})` line is dead code.** `commercialNextStep` always overwrites it when `!closed`. It does no harm, and it agrees with your point that the final title isn't "Actualizando". It is misleading to read, though. Removing it doesn't change behavior. That's optional and outside the scope you set.

**3. "Revoke unaffected" holds for the action, but not for the pending list.** Take `state==='waiting'` with no pending items and a revoked `nextAction`. The action correctly becomes "Autorización revocada" with owner Creditek. The pending list, however, now shows "NOVA está validando los cambios. Responsable: NOVA" next to it. Before this change it showed the Creditek item, which matched the revoke action. `renewalRequired` has the same mismatch: the title asks the client to renew while the list says NOVA is validating. This only matters if `waiting` can occur together with revoke or renewal. Please confirm that against real data before treating it as unaffected.

### Suggested test additions
- In `waiting is automatic`, assert the real final title: `assert.equal(a.nextAction.title,'Validación en proceso')` and `assert.doesNotMatch(a.nextAction.detail,/Creditek/)`.
- A precedence test: `commercialStoreWorkflow({checks:[{status:'delayed'}],pending:[]},'waiting')` should give owner Creditek and title "Validación demorada".
- If issue 3 matters, add a revoke test: `nextAction:{title:'Autorización revocada…'}` with `waiting`, asserting title and owner. Optionally also assert that no NOVA item appears in `pending`.

### Harness note
The slice only works if `// Minimal short-lived closing receipt.` appears after `commercialStoreWorkflow` in `index.mjs`. I couldn't check that without tools. `referenceFamilyMismatch` isn't defined in the vm context, which is fine for these tests because none of them create an Andrea reference.
