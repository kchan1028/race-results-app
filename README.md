# Race Results App

An app for publishing and browsing race results.

## Who it serves and the problem it solves

The first release is a private timing trial for Berkeley Bicycle Club at the 2027 Berkeley Omnium. Club staff will compare their manual timing with the official OnTheDay results. [Product scope](product.md#scope-of-the-first-release).

## What works today

The home page introduces the Berkeley Omnium timing trial. The timing console is implemented and tested with fictional data. The private trial at the 2027 Berkeley Omnium is still ahead. [Feature overview](feature.md).

| Desktop | Phone |
| --- | --- |
| ![Race Results App home page on desktop](docs/screenshots/home-desktop.png) | ![Race Results App home page on a phone](docs/screenshots/home-mobile.png) |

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
