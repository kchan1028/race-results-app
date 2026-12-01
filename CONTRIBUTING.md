# Contributing to Race Results App

This guide explains how to propose a change, make it, and get it reviewed. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). To run the code, follow [docs/runbooks/local-setup.md](docs/runbooks/local-setup.md).

## The one rule that applies to every change

Every change reviews [product.md](product.md) and [roadmap.md](roadmap.md) for impact, and also [feature.md](feature.md), [SECURITY.md](SECURITY.md), the [test plan](docs/testing/test-plan.md), and the [audit findings](AUDIT.md). AI agents follow the same rules; their local instruction file is not tracked.

- Update `product.md` when requirements, scope, user flows, business rules, acceptance criteria, or product decisions change.
- Update `roadmap.md` when priorities, dependencies, milestones, blockers, or delivery status change.
- Update `feature.md` when a feature is added, removed, or changes status, and `SECURITY.md` when the change touches sign-in, roles, permissions, payments, personal data, secrets, or routes open without sign-in.
- Update [AUDIT.md](AUDIT.md) when the change introduces, fixes, or invalidates a recorded finding. Only verification evidence closes a finding.
- When a change affects a document not at all, say so in the change summary instead of making cosmetic edits.
- Keep `README.md` and affected guides consistent with the implementation. Mark roadmap work complete only after its acceptance criteria are verified. Distinguish planned, implemented, and verified behavior.

Reviewers send back any change whose summary does not state its impact on these documents.

## How to propose a change

1. **Check the source documents.** Search `product.md` and `roadmap.md` first; many questions are answered there, including what is out of scope.
2. **Decide what kind of change it is.**

   | Kind of change | Where it goes |
   |---|---|
   | New or changed requirement, rule, flow, or acceptance criterion | `product.md` |
   | New priority, dependency, milestone, blocker, or status | `roadmap.md` |
   | Significant technical choice (stack, data store, hosting, provider, integration approach) | New ADR in [docs/decisions/](docs/decisions/README.md) |
   | How we work, write, or test | The relevant guide in [docs/](docs/documentation-guide.md#where-things-live) |
   | Implementation of planned work | Code plus the docs it affects |

3. **Write down the problem first:** who is affected, what goes wrong, and how you will know the change worked. Link the requirement or roadmap item.
4. **Raise open questions early** and record them as [product.md](product.md#open-decisions) describes.

## How to make a change

1. Branch from `main` with a short descriptive name, such as `docs/setup-errors` or `feat/<thing>`.
2. Keep the change focused on one problem.
3. Follow [docs/coding-guide.md](docs/coding-guide.md) and [docs/documentation-guide.md](docs/documentation-guide.md).
4. Use fake data only. Never commit secrets, `.env` files, or real personal data.
5. Run the tests for what you changed, as the [test plan](docs/testing/test-plan.md) describes, and record scope and results in the pull request. Run `node scripts/check-doc-links.mjs`.
6. Write the change summary.

## Change summary

Put this in the pull request description (the [pull request template](.github/pull_request_template.md) fills it in) or the commit body:

```text
What changed:
Why:
Product impact (product.md): <sections updated, or "None" plus the reason>
Roadmap impact (roadmap.md): <sections updated, or "None" plus the reason>
Feature impact (feature.md): <rows updated, or "None" plus the reason>
Security impact (SECURITY.md): <sections updated, or "None" plus the reason>
Audit impact (AUDIT.md): <findings added, updated, or closed, or "None" plus the reason>
Docs updated: <README or guides touched, or "None needed" plus the reason>
Test plan: <"Test plan updated: what changed and why" or "No test plan update needed: brief reason">
Status: Planned | Implemented | Verified (say what was checked and how)
Open questions:
```

Commit messages, pull request text, comments, issues, and milestones never name AI tools or agents. Name roles: author, verifier, reviewer.

## Review expectations

- Every change gets a reviewer who did not write it. While the team is one person, the author reviews their own change a day later against this list and says so.
- Changes touching published results (placings and times), personal data, or permissions need a reviewer who understands that area and a test for the failure case.
- A pull request can merge once independent review clears it and all required checks pass.
- Reviewers check:
  - [ ] Impact on product, roadmap, feature, security, and audit documents is stated and correct
  - [ ] The `Test plan` line is present and true
  - [ ] Docs describe what exists, labeled Planned, Implemented, or Verified
  - [ ] No secrets or real personal data
  - [ ] Relative links work and Mermaid diagrams render
  - [ ] Tests cover the acceptance criteria the change claims, and CI is green

## Architecture decisions

Write an ADR when a choice is expensive to reverse or affects several parts of the system ([process and template](docs/decisions/README.md)). Do not edit an accepted ADR's decision; write a new one that supersedes it.

## Reporting a problem

Open an issue with one of the [issue forms](.github/ISSUE_TEMPLATE/). Leave out real personal data. Security weaknesses and exposed private data are reported privately as [SECURITY.md](SECURITY.md) describes.

## License

No license has been chosen yet ([OD-4](product.md#od-4-license)). The repository is private and does not accept outside contributions until one is.

## Questions

If something here is unclear, that is a documentation bug. Open an issue or a change that fixes the wording.
