# Documentation guide

Where each kind of information lives, how to describe the status of work honestly, and how to write documentation a new contributor can act on. Follow it for every document in this repository.

## Document maintenance rule (mandatory)

Every change reviews [product.md](../product.md) and [roadmap.md](../roadmap.md) for impact, as [CONTRIBUTING.md](../CONTRIBUTING.md#the-one-rule-that-applies-to-every-change) describes. When a change affects neither, the change summary says so.

## Where things live

Each fact has one home. Other documents link to it instead of copying it.

| Information | Home | Notes |
|---|---|---|
| Requirements, scope, flows, business rules, acceptance criteria | [product.md](../product.md) | Source of truth |
| Phases, priorities, dependencies, risks, delivery status | [roadmap.md](../roadmap.md) | Source of truth; the only roadmap |
| Feature overview | [feature.md](../feature.md) | Summary; not a competing roadmap |
| Project summary and document map | [README.md](../README.md) | Must match the two sources |
| How to propose and review changes | [CONTRIBUTING.md](../CONTRIBUTING.md) | Issue forms and the pull request template follow it |
| Conduct | [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) | |
| Audit findings and closure evidence | [AUDIT.md](../AUDIT.md) | Public-safe |
| Security reporting and requirement summary | [SECURITY.md](../SECURITY.md) | |
| Accessibility target, checks, barrier reports | [ACCESSIBILITY.md](../ACCESSIBILITY.md) | |
| Visual system | [DESIGN.md](../DESIGN.md) | |
| Technical structure and constraints | [architecture.md](architecture.md) | Proposed until ADRs accept it |
| Significant technical decisions | [decisions/](decisions/README.md) | One file per decision |
| Domain rules for code | [coding-guide.md](coding-guide.md) | |
| Implemented database tables and constraints | [data-model.md](data-model.md) | |
| Where code lives | [codebase-map.md](codebase-map.md) | Navigation only; the code wins |
| Test scope, verification, release gates, evidence | [testing/test-plan.md](testing/test-plan.md) | |
| Shadow timing operations | [Race-day runbook](runbooks/shadow-race-day.md) | Planned until the production rehearsal |
| Setup and troubleshooting | [runbooks/](runbooks/local-setup.md) | |
| Writing rules, status vocabulary, glossary | This file | |

### Repository structure

```text
.github/    issue and pull request templates, CI workflows, CODEOWNERS
.agent-pipeline/  generated test map for the agent pipeline
docs/       guides, decisions, runbooks, test plan
scripts/    repository scripts (documentation link check)
src/app/    Next.js routes and root layout
src/client/ browser-side timing storage
supabase/   database migrations and SQL tests
tests/      synthetic fixtures, fixture integrity checks, browser specs
```

The local app starts in `src/app/`. Browser specs live in `tests/e2e/`. Update this tree when a top-level folder is added, moved or removed.

### Naming conventions

- Documentation files use lowercase kebab-case (`check-in-outage.md`). The exceptions are the conventional root files (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`) and the source documents (`product.md`, `roadmap.md`, `feature.md`), whose names stay fixed because other files link to them.
- ADRs are numbered: `docs/decisions/0001-short-title.md`. Numbers are never reused.
- Runbooks are named for the task they support: `docs/runbooks/<task>.md`.
- Use domain terms exactly as defined in the [glossary](#glossary).

## Status vocabulary

Describe every feature, phase, or behavior with one of these words. Do not use "done", "ready", or "supported" on their own.

| Status | Meaning | Evidence needed |
|---|---|---|
| Planned | Described in `product.md` or `roadmap.md`; not started | A requirement or roadmap item |
| Proposed | A design or decision under discussion | A document or ADR marked Proposed |
| In progress | Started but not usable | A branch or partial change |
| Implemented | Exists in `main` | The commit or file |
| Verified | Implemented, and its acceptance criteria or exit gate have been checked | Test results or sign-off, linked from `roadmap.md` |
| Blocked | Cannot proceed until a named dependency is resolved | The dependency and its owner |

Only Verified work counts as complete on the roadmap.

## How to write

Write for a reader who is smart, busy, and may not be a software engineer.

- **Lead with the point.** Conclusion or instruction first, then reasons in order of importance.
- **One idea per paragraph.** Headings state the point, not vague labels such as "Notes".
- **Define technical terms** the first time, or link to the glossary.
- **Be specific.** Name the role, screen, field, and number.
- **Be honest about uncertainty.** Say what is unknown and who owns the question.
- **Cut filler.** No "it's important to note", "seamless", "robust", "leverage". No em dashes as sentence separators. No closing paragraph that repeats the page.
- **Instructions are numbered steps**, each starting with a verb and saying what you should see.

## Diagrams

- Use Mermaid in fenced `mermaid` blocks, with a plain-English explanation directly below.
- Label diagrams of unbuilt behavior as proposed. Quote node labels (`A["Label"]`). Keep to one idea, about 20 nodes at most.

## Links

- Relative paths between repository files; heading anchors for sections. When you rename a heading, search for links to its old anchor.
- Descriptive link text, never "click here".
- External sources include the date reviewed when the content can change.
- `node scripts/check-doc-links.mjs` checks every relative link and anchor in tracked Markdown.

## Documenting setup and troubleshooting once code exists

The setup runbook is [runbooks/local-setup.md](runbooks/local-setup.md) and problems go in [runbooks/troubleshooting.md](runbooks/troubleshooting.md). Any change that alters how the app is installed, configured, or run updates them in the same change, using the templates below. Do not write setup steps for software that does not exist.

### Setup runbook template

````markdown
# Local setup

Last verified: <date> on <operating system and version> by <role>

## What you need
- <tool> <exact version>, and where to get it

## Steps
1. <Verb> <thing>. Expected result: <what you see>.

## Check it worked
<one command or action and its expected output>

## Configuration
| Setting | Purpose | Where the value comes from | Secret? |
|---|---|---|---|
````

### Troubleshooting entry template

Add entries to `docs/runbooks/troubleshooting.md`, one heading per symptom, written as the user sees it:

````markdown
## <Symptom as the user sees it>

Who sees it: <role>
Likely causes:
1. <cause>: how to confirm, how to fix
Escalate to: <role> if not fixed in <time>
Last confirmed: <date>
````

Rules for runbooks:

- Every command must have been run by the author on the date shown.
- Never put real secrets, passwords, or personal data in a runbook. Refer to where the secret is stored.
- When a step changes, update the "Last verified" line.

## Glossary

If a definition here conflicts with `product.md`, `product.md` wins.

| Term | Meaning in this project |
|---|---|
| ADR | Architecture decision record: one significant decision and its tradeoffs |
| Idempotency | Processing a repeated request only once, so retries cannot create duplicates |
| Crossing | One record that a bib passed the line at a timestamp; raw input, never a place |
| Wave | One race start with one gun time; several categories can share it |
| Provisional / Official | Results public but unsigned / locked by an official's sign-off |
| DNS, DNF, DQ, OTL, PULLED | Did not start, did not finish, disqualified, over the time limit, pulled from the race |

## Review checklist for documentation changes

- [ ] Product and roadmap impact stated in the change summary
- [ ] Status words match the [status vocabulary](#status-vocabulary)
- [ ] Each fact lives in one home; other documents link to it
- [ ] Terms match the glossary
- [ ] `node scripts/check-doc-links.mjs` passes
- [ ] Every Mermaid diagram parses and has a plain-English explanation
- [ ] No secrets, real personal data, or unsupported claims
