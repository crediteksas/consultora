# Preserve incomplete-photo recovery

Narrow compatibility adjustment to pending-status presentation repair 4c366b15. Missing photo => complete_photo => original OTP-verified recovery. Existing-photo correction remains correct_photo; replacing committed photos/name editing is still unimplemented. No write/auth/provider/decision/schema changes.

32 isolated tests and syntax PASS. Claude APPROVED exact function snippets. Original enrollment token is const from page URL, not a per-customer credential; actual recovery requires same-customer OTP as before. Different customer session still cannot inherit read tokens.
