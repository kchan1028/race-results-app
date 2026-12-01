# Security policy

Status: The local scaffold serves an informational home page. Race fixtures use fictional data. Nothing handles sign-in, payments or personal data today. Keep this true; every change that makes it untrue updates it.

## Supported versions

`main` only.

## What to report

Anything that could expose personal data, let someone act with permissions they should not have, move money incorrectly, or leak secrets.

## How to report

Do not open a public issue, pull request, or discussion. Use GitHub's private vulnerability reporting: https://github.com/kchan1028/race-results-app/security/advisories/new. Include what you found, how to reproduce it with fake data, and the impact you expect.

## What happens next

The project owner acknowledges a report within 7 days, coordinates the fix privately, and credits the reporter if they want.

The [race roster tables](docs/data-model.md) have row-level security enabled and API-role grants revoked. The [entry ruling table](docs/data-model.md#entry-rulings) has the same protections. Access policies are Planned. Use synthetic data for local testing.

## Security requirements the product is held to (Planned)

- Role-based access for owner, organizer, timer and official, enforced in the database; the public reads only ([product.md](product.md#quality-requirements)).
- Public pages show only name, team and category; licence numbers and birth years stay private ([product.md](product.md#quality-requirements)).
- Secrets come from the environment and are never committed ([coding guide](docs/coding-guide.md#roles-privacy-secrets-and-audit-history)).
