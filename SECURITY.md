# Security policy

Status: Nothing is built yet: the repository holds only documentation and working rules. Nothing handles sign-in, payments or personal data today. Keep this true; every change that makes it untrue updates it.

## Supported versions

`main` only.

## What to report

Anything that could expose personal data, let someone act with permissions they should not have, move money incorrectly, or leak secrets.

## How to report

Do not open a public issue, pull request, or discussion. Use GitHub's private vulnerability reporting: https://github.com/kchan1028/race-results-app/security/advisories/new. Include what you found, how to reproduce it with fake data, and the impact you expect.

## What happens next

The project owner acknowledges a report within 7 days, coordinates the fix privately, and credits the reporter if they want.

## Security requirements the product is held to (Planned)

- Publish only the participant data a requirement needs ([product.md](product.md#quality-requirements), OD-3).
- Secrets come from the environment and are never committed ([coding guide](docs/coding-guide.md#roles-privacy-secrets-and-audit-history)).
