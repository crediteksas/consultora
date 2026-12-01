**APPROVED**

The blocker is resolved. In `pendingNovaIntakeProgress`, every returned photo task now ends with `action: null`:
- `needs_correction` returns `correct_photo` from `novaPhotoTask`, and the `if(task.action){task.action=null;…}` guard then clears it.
- `manual_pending` already returns `null`.
- `missing`, `auto_approved` and `andrea_approved` are filtered out before `novaPhotoTask` is called, or it returns `null` for them, so no other action can come back.

The two new tests cover the gaps I flagged: the manual-pending handler with no task action, and the DOM with no task-level link. The scope is unchanged and the text doesn't claim the store can edit anything itself.

I didn't run anything (you asked for no tools), so this verdict relies on the code and the 30/30 output you pasted.

Non-blocking notes, for a later commit if you want them:
1. **Dead code:** the `task.detail.replace(' Para corregirla, retoma la solicitud guardada…','')` no longer matches anything `novaPhotoTask` produces. It's harmless but you can delete it.
2. **Wording:** before intake, a `needs_correction` task still says "Consulta este pendiente desde la gestión de la tienda." alongside the title "Hay información por corregir", but there's no action or link. It's accurate if this card is only ever shown inside store management. If it can show up anywhere else, consider softening that line.
