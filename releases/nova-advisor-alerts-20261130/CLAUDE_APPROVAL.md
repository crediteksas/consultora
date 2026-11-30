# APPROVED

I reviewed only the code you pasted. I ran no tools and executed nothing.

## The v2 blocker is resolved

- **Server side:** `registrationStatus` mints a read token only when the status is `ok===true`, 2xx, and `nova_status` is `received_by_nova` or `pending_sync`. `pending_documents`, `review_required` and `legacy_authorization_required` come back unchanged from `finalizeDocumentUpload` with no token. The deep-equal test on the full body confirms this, and `calls.length===0` shows no scope read happens.
- **Client side:** any other `nova_status` makes `rememberNovaFollowup` set `token` to null and `readOnly` to false. Because `rememberNovaFollowup` runs before any later 401, `fetchNovaFollowup` cannot fall back to a stale read token. The test asserts exactly one `documentos_session` call.
- **Read path:** it never calls finalize or issues a new token, so lifetime is fixed at last issuance plus 8h. TTL is pinned in the claims, the key is derived per purpose, and the exact boundary is tested.
- **`pending_sync` copy:** both strings are replaced, the claim that documents were confirmed is gone, and the advisor action is shown through `renderProgressRecovery('sync_pending')`. The extracted form and the embedded literal stay identical, as the isolation test checks.
- **`enlaceToken` gating:** both photo recovery links are gated on it. The staff `editingDetail()` includes `$('photo').open`, and a test covers the photo-dialog confirm.

## Non-blocking notes

1. **Reconciliation coverage is not visible in this code.** The `catch` in `finalizeDocumentUpload` returns `pending_sync` even when `kora_nova_finalize` itself failed. Once the 30-minute write session expires, the client only uses the read path, which never retries finalize. Recovery then depends entirely on the SQL in `kora_nova_reconcile`, which isn't shown. Before deploying, confirm with a query that it picks up sources whose finalize never succeeded, not just stuck jobs that were already queued (CLAUDE.md §4). If it doesn't, the outcome is still safe: the case stays `pending_sync` and the advisor action is offered. It just wouldn't resolve on its own.
2. **Staff live update repeats every 15s while the user is editing.** `detail.workflow` is not updated on the editing branch, so `workflowChanged` stays true. Each tick then recreates `#liveEditUpdate`, which replaces a focused "Ver acciones actualizadas" button and makes the `aria-live` region announce again. A fix would be to skip re-rendering when the `nextAction` content hasn't changed. This is cosmetic and accessibility-related.
3. **An expired read token keeps polling.** Once `readOnly` is set and the token expires, every poll returns 401 until the page is reloaded. The existing backoff covers this, so it's harmless.
4. **Untracked files that shouldn't be committed:** `claude-final-payload*.txt`, `claude-final-review*.txt`, `*.log`, `dry-*/`, and the `*-preview.html` and `*-script-*.mjs` files. Check what `wrangler.clientes.jsonc` contains before committing it.
