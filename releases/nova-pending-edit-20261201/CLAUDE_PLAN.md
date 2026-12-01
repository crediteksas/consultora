I haven't started this. **This session has no file, shell or git tools.** I can only reach external connectors (Gmail, Drive, Notion, Alpha Vantage and similar), so I can't read the repository, run `tsc`/tests, apply migrations, commit or deploy. Under the repo's rule #4 (check the real code, not memory), I also shouldn't write a plan that claims to match code I can't see. Please re-run this in a Claude Code session with Read/Edit/Bash enabled in `/private/tmp/nova-advisor-alerts-20261130`.

Some things from the starting git snapshot to sort out before that session begins:

1. **Branch:** you're on `fix/nova-advisor-alerts-release-20261130`. This feature is large and unrelated to that release, so I'd start a new branch from `main` (e.g. `feat/nova-pending-application-edit`) so each commit can be explained in one sentence.
2. **Unrelated uncommitted changes:** `nova-advisor-alerts` receipts and the `nova-store-notice-copy` preflight receipt are modified but not committed. I wouldn't fold them into this work, so decide whether to commit or set them aside first.
3. **Untracked folders and files:** `releases/nova-pending-edit-20261201/` is already there. It may be an earlier, unfinished attempt at this same feature, so I'd read it before writing anything. `releases/nova-self-service-corrections-20261201/CLAUDE_MISSING_COMPAT_APPROVAL.md` and `review-missing.txt` look like a review that hasn't been approved yet. The `wrangler-*.log` files suggest deploy and dry-run attempts happened that aren't recorded in a commit.

Once I have code access, I'll do this in order and stop for your review at each gate:

1. **Read the real code:** `nova_retail_save` and its customer advisory lock, the OTP/recovery and tracking-token code, the document-session issuance, the intake-token endpoint, the existing photo-check model call, the NOVA bridge's source reading, the status page with its polling and missing-photo recovery, the existing reference store management, and the migration history.
2. **Write the plan, checked against that code:** token format, the RPC's signature and grants, the audit table schema, how `editVersion` fits into the summary and fingerprint, the reconcile endpoint, and the UI states. I'll flag every place your spec doesn't match the code, for example if the verified OTP ID isn't actually kept on the document token today. **Gate 1: you review the plan.**
3. **Implement and test:** handler tests with fictional storage, AI and database; native transaction, lock and ACL tests against an isolated schema, with proof that the migration works on both upgrade and rebuild; a mobile UI render. **Gate 2: you review the exact diff and test output.** No migration or deploy happens before this.
4. **After approval:** GitHub commit, then apply the migration, then publish the Worker with capture/config guards, then verify live.

One question needs an answer before step 2. For the token that decides whether to allow an edit, should a fresh verified OTP count from the original OTP verification time, or should recovery require a new OTP each time someone opens the editor? Your spec says recovery "resumes" the same source, which could mean either.
