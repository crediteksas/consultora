# Verdict: REJECTED. One blocker left, and it should be quick to close

The new fixture closes most of the earlier Blocker 1. One gap is left. The test mocks the service bridge, and that bridge is the layer that can still stop every retail decision.

## Blocker: the `retail-db` bridge has not been shown to forward the new RPC

In production, `db()` sends every kora call through `env.NOVA_RETAIL_DATABASE.fetch` to the clientes worker's `/internal/retail-db`. `source()` now calls `rpc/nova_pending_edit_effective` for every source, including unedited ones.

The fixture replaces that bridge with a function that answers any path. If the real bridge only allows a fixed list of paths, and `novaEditRpc` in the same codebase does use one, the new RPC is refused. Then:
- `source()` throws on every call;
- `reconcileOne`, the cron, the intake hook and the webhook reconcile all fail;
- `reconcile()` only logs `retail_reconcile_unavailable`.

That is the same severity as the original risk 1, just one layer lower.

**What would close it:** paste the `/internal/retail-db` handler. If it forwards paths without a list, show that. If it uses a list, show `rpc/nova_pending_edit_effective` (POST) on it, plus a clientes test that the bridge forwards that path and still refuses an unlisted one.

## Release condition, because no production SQL is applied yet

1. Apply the migration first. If NOVA deploys before it, `nova_pending_edit_effective` does not exist, and `source()` fails for every source.
2. Then deploy the clientes bridge, if its allowlist changes.
3. Then deploy NOVA.
4. Turn on the clientes edit route/UI last.

Unedited cases are safe at every step in this order: the old NOVA sends no `editVersion`, which equals a null effective version. Write the order into the release receipt.

## Closed by the new fixture

- **(a) Name overlay and `editVersion`:** both the no-edit and the one-edit case run through the real `source`, `evidence` and `reconcileOne` code, and `nova_retail_save` receives the matching version. `source(…, {signal})` and the 4-argument `rpc` are confirmed in the pasted code.
- **(c) Reconcile route:** a bad token returns 401, a stale version returns 409, a matching version returns 200 with `revision:2`. Exactly one save happens across all three requests, and no requery or dispatch call is made.
- **(d) Other routes:** `/pilot/retail-preview` still reaches the earlier `nova_entry_default.fetch` and makes no database calls.
- **The `retail` / `nova_entry_default` binding risk:** closed, because the module was actually evaluated and the route returned 200.

## Gaps to fix or accept explicitly (not blocking)

1. **The test for (b) is weaker than its name.** The regex `rpc\(env,\s*"nova_retail_save"` would miss `rpc(env,'nova_retail_save'` with single quotes and `db(env,"kora","rpc/nova_retail_save",…)`.
   - **Fix:** assert `(code.match(/nova_retail_save/g)||[]).length===1`. This is cheap and makes the "one authoritative callsite" claim actually checked.
   - **Also confirm:** no SQL function (for example `kora_nova_finalize`, `confirm_delivery` or `request_queries`) calls `nova_retail_save` internally with a summary built a different way.
2. **The test does not prove that `recoverQueries:false` is passed.** The fixture's AURA receipt list is empty and there are no case rows, so the recovery branch can never run, whatever the flag says. Add a case where:
   - a receipt exists (so there is an application id);
   - `caseRows[0].query_request_id` is set;
   - no job has that batch id.
   Then assert that `rpc/nova_retail_requery` is never called through the edit route. Otherwise an edit could quietly trigger provider re-queries.
3. **Carried over from the last review, still open or accepted:**
   - no total cap on edits per source, or cooldown before Andrea is re-notified;
   - legacy `image/jpg` values or missing objects give a misleading error message;
   - the closure note says edits share the registration rate-limit key, but the code uses a new `edit:<source>` key. Fix the wording or share the key.

## Permission certificate flattening

This looks acceptable from what was pasted:
- The previous combined release stays pinned and byte-checked, and its own contracts are re-run by the new isolation test.
- The migration hashes are a superset of the previous ones.
- The runner, gate and baseline are unchanged.
- The gate passes over 25 objects in both upgrade and rebuild.

One small thing: the isolation test asserts `tests>=27` while the receipt records 28. Tighten it to `>=28` so that dropping a check is caught.

Once the bridge evidence is pasted, and it is either pass-through or allows the new path with a test, I would approve. The deploy order above should be recorded as a release condition.
