# NOVA: family reference replacement repair

Target database: AURA (ditiwpndvmyuqcagupea) only. No Worker deployment or KORA migration is required. The CLI-created SQL is intentionally kept in this release's aura-migrations directory, following the separate AURA release artifacts; it must not be run against the KORA project.

Root cause: the existing Worker classifies a completed, identity-matching family reference reporting friend/coworker/other as replaceable. The AURA SQL function still rejects that same completed response with REVIEW_REQUIRED. The correction aligns only that rule.

No grants, owner, RLS, search_path, financial rules or provider results are changed. Consent, actor, scope and terminal checks in the Worker remain intact. Original reference answers remain stored and superseded only by the established replacement transaction. Existing pending replacement recovery performs the original authorized replacement; no customer data is manufactured.

Validation: native PostgreSQL 17.6 synthetic fixtures reproduce the original error, exercise the exact guarded migration, and check allowed and denied cases. Claude approved the original 16-check package; additional guard/type assertions cover his non-blocking suggestions.

Publication: commit/push before applying the exact AURA migration. Verify live function/ACL metadata afterward, then observe normal automatic pending-replacement recovery and delivery status. Do not confuse accepted/sent/delivered with a reference response or a final credit decision.

Production verification: applied through Supabase MCP to AURA as version `20261201225435`. Live function MD5 `867c49fae25582b6ac53d2ad140d6814`; owner, ACL, INVOKER and empty search_path unchanged. The scheduled Worker recovered the preexisting replacement at 22:55:15 UTC and reconciled the case to waiting for the replacement family reference. No manual data fix or platform requery was used. Delivery is tracked separately from applying the replacement.

Final delivery observation: the normal scheduled Worker sent the replacement reference invitation; WhatsApp confirmed delivered at 2026-12-01T22:56:39Z and read at the subsequent status update. One attempt. The reference response remains pending; this is not a credit authorization.
