# Race Results App

An app for publishing and browsing race results.

## Who it serves and the problem it solves

Club and regional bike race promoters still time with a clipboard and post a PDF hours later. This app lets a club time its own races and post live, correct results within minutes, signed off by an official. Detail is in [product.md](product.md#problem).

## What works today

The repository contains documentation, working rules and [synthetic race fixtures](docs/testing/test-plan.md#synthetic-race-fixtures). The stack is chosen ([ADR 0001](docs/decisions/0001-stack.md)) but there is no application code yet, so the commands below are Planned and will not work until the app is scaffolded.

### Try it locally

```sh
npm ci
npm run dev
```

Full steps and troubleshooting: [docs/runbooks/local-setup.md](docs/runbooks/local-setup.md).

## Project status and next milestone

See [roadmap.md](roadmap.md#delivery-status). This section summarizes it and must not contradict it.

## Documentation

| Read this | For |
|---|---|
| [product.md](product.md) | Requirements, scope, rules, acceptance criteria |
| [docs/product-spec.md](docs/product-spec.md) | The original product and technical spec |
| [roadmap.md](roadmap.md) | Phases, priorities, status |
| [feature.md](feature.md) | Feature overview |
| [docs/architecture.md](docs/architecture.md) | System design |
| [docs/codebase-map.md](docs/codebase-map.md) | Where code lives |
| [docs/testing/test-plan.md](docs/testing/test-plan.md) | How changes are tested |
| [docs/documentation-guide.md](docs/documentation-guide.md) | Where each fact lives, status words, glossary |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).

## Security and accessibility
Report security problems privately as [SECURITY.md](SECURITY.md) describes. Accessibility target and barrier reports: [ACCESSIBILITY.md](ACCESSIBILITY.md).
## License

None has been chosen yet ([open decision](product.md#open-decisions)).
