# Coding guide

Domain and code rules for Race Results App. Where code lives is in the [codebase map](codebase-map.md); system design is in [architecture.md](architecture.md).

## Repository structure and commands

No application code yet; the folder layout is in the [documentation guide](documentation-guide.md#repository-structure). Commands are listed once, in the [test plan](testing/test-plan.md#commands) and [local setup](runbooks/local-setup.md).

## Document maintenance rule (mandatory)

See [CONTRIBUTING.md](../CONTRIBUTING.md#the-one-rule-that-applies-to-every-change).

## General principles

- The server is the authority; never trust the client.
- Rules every caller needs live in `src/shared/`, and every caller uses them.
- Fail loudly: no swallowed errors, no silent fallbacks that hide a wrong result.

## Keep the code simple

Ask four questions about every change. When they conflict, KISS breaks the tie: add an abstraction only when it lowers the total complexity of today's code.

| Principle | Question |
|---|---|
| KISS | Can a competent developer follow this without extra ceremony? |
| DRY | Is the same business rule written in more than one place? |
| Single responsibility | Does this module mix jobs that change for different reasons? |
| Open/closed | Does every new case mean editing the same branching code again? |

**One rule, one place**

- DRY means repeated knowledge, not code that looks alike. Merge only code that expresses the same rule and would change together.
- Before writing a rule, calculation, query, formatter, or validation, search for one that exists (`src/shared/` first). Use it; if it almost fits and expresses the same rule, extend it.
- A condition or query used in more than one place is defined once and reused.
- Types shared across a boundary are imported, not retyped.
- Numbers and labels with one meaning are constants, never retyped as text.

**No complexity without a second caller**

- Do not add a helper, option, parameter, or default until two real callers need it.
- No fallback, optional field, or branch for a case that cannot happen.
- No configuration, feature flag, or new dependency for something one line does.
- Prefer deleting code to adding it.
- A boolean that switches a helper's behavior, or a shared helper that keeps gaining special cases, means the abstraction is wrong; inline it.

**One job per module, extended where it keeps changing**

- State a new module's job in one sentence. Split it when its parts change for different reasons, not by reflex.
- A plain `if` on a type is fine for one or two cases. At the third case, or when the same branch appears in two places, use one class or function per case behind a small interface.

**Leave nothing stale**

- When a change makes code unused, delete it in the same change, including tests of removed behavior.
- When a change makes a comment, name, message, or document untrue, fix it in the same change.
- Do not write "for now" or "until X exists" without checking it is still true.

A duplicate, dead code, or stale assumption found outside your task goes under "Open questions" in the change summary; do not fix it silently.

## Naming conventions

Not set; they are written down with the app scaffold ([ADR 0001](decisions/0001-stack.md)).

## Domain rules

- **Never store places.** Results are computed from crossings and status flags ([ADR 0002](decisions/0002-results-from-crossings.md)), so a correction recalculates everything.
- **Crossings are append-only.** An edit creates a new version; nothing is hard-deleted after Provisional, so the audit trail holds.
- **Only accepted crossings count.** A proposed `cv` crossing counts once an official accepts it or the logged auto-accept rule does; results stay Provisional until an official signs off, so automation never makes a result official alone.
- **The results engine is deterministic and pure.** Same input, same output, on client and server ([results rules](../product.md#results-rules)).
- **Time is UTC epoch ms.** Convert to the event's timezone only for display.
- **Sync is idempotent.** Crossings carry client-generated IDs so retries never duplicate.

## Roles, privacy, secrets, and audit history

- **Secrets** come from the environment, never from the repository. `.env` files are never committed.
- **Privacy:** collect only what a requirement needs; fixtures use clearly fake data. Fixtures modeled on past races are synthetic (invented riders, teams and times); real rider data and real results are never committed, because placings and times can identify riders even without names.
- **Roles:** owner, organizer, timer and official sign in; the public reads without signing in. Enforce roles with row-level security, not only in the UI.
- **Audit history:** every change after Provisional writes an audit log entry with actor, before and after; result overrides need a reason.
- **Public data:** only name, team and category ([privacy](../product.md#quality-requirements)).

## Accessibility and mobile usability

- Target WCAG 2.2 AA ([ACCESSIBILITY.md](../ACCESSIBILITY.md)).
- Every action works with a keyboard alone; focus is visible.
- Every form field has a visible label; errors say what is wrong and how to fix it.
- Layouts work at 375 px wide with no horizontal scroll; touch targets are at least 44 by 44 px.
- Color is never the only signal.

## Testing and review

### What must be tested

New or changed behavior gets a test, including the failure case for published results (placings and times), personal data, or permissions. When to run what: [test plan](testing/test-plan.md).

### Review

- Every change is reviewed by someone other than the author when possible ([CONTRIBUTING.md](../CONTRIBUTING.md#review-expectations)).
- Changes touching published results (placings and times), personal data, or permissions need a reviewer who knows that area.

### Labels and milestones on issues

Every new GitHub issue gets:

- One type: `bug`, `documentation`, `accessibility`, `ci`, `enhancement`, or `usability` (an observation; the owner decides before anyone codes).
- One severity on a bug: `sev:high` (wrong result in published results (placings and times), personal data, or permissions with no workaround), `sev:medium` (wrong behavior with a workaround), or `sev:low` (minor or cosmetic).
- `release-blocker` when the bug touches published results (placings and times), personal data, or permissions.
- Its area labels: `area:results`, `area:ui`, `area:docs`.
- The milestone for the [roadmap](../roadmap.md) phase that must fix it.

Milestones only group issues. Scope, priority, and status stay in `roadmap.md`; there is no project board.

### Branches after a pull request

- GitHub deletes a merged pull request's branch (repository setting "Automatically delete head branches"). The branch of a pull request closed without merging is deleted by hand.
- Locally, remove the worktree (only when it has no uncommitted work) and branch as soon as the pull request merges or closes. Set `git config fetch.prune true` once per clone.

## Architecture decision records

Write an ADR before a choice that is expensive to reverse: the stack, data store, hosting, authentication, a provider, or an integration pattern ([process](decisions/README.md)).
