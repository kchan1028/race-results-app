<!--
Keep the pull request focused on one problem. Format from CONTRIBUTING.md (change summary) and
docs/testing/test-plan.md (section 3). Write "None" plus a reason for any document the change does not
affect. No real personal data, secrets, or security details here, and no AI tool or agent names.
-->

## Change summary

```text
What changed:
Why:
Product impact (product.md):
Roadmap impact (roadmap.md):
Feature impact (feature.md):
Security impact (SECURITY.md):
Audit impact (AUDIT.md):
Docs updated:
Test plan: <"Test plan updated: what and why" or "No test plan update needed: why">
Status: Planned | Implemented | Verified (what was checked and how)
Open questions:
```

## Verification

```text
Author: <author>
Verifier: <independent verifier> | Pending (reason)
Tested commit: <full SHA>
Author checks: <commands run> -> <results>
Verifier checks: <commands and scenarios> -> <results>
Remaining gaps: <untested areas, blocked checks, assumptions>
```

## Checklist

- [ ] Tests for the changed behavior, affected integrations, and relevant regressions ran (or the documentation-only rule applied)
- [ ] `node scripts/check-doc-links.mjs` passes
- [ ] Every tracked Markdown file was checked for what this change affected
- [ ] No secrets, real personal data, or sensitive security details
