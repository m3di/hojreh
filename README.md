# Hojreh · حجره

**An open source online shop you can run with your own AI agent.**

*Hojreh* is the Persian word for a merchant's shop in a bazaar. Deploy it, connect your agent
over [MCP](https://modelcontextprotocol.io), and set up products, theme, homepage and promotions
by describing what you want. A full admin panel shows everything the agent does and can do the same work.

> **Status: early.** Version 0.1 sells: catalog, theme, guest checkout, orders, payment, panel and MCP. It has not run many
> real shops yet, and payment through Zarinpal has only been tested against a stand-in, so make a small real payment first.
> Staff get alerts in Telegram; there are no messages to customers yet. [Install it](docs/deployment.md) · [Roadmap](ROADMAP.md)

## Principles

- **MCP is a core surface.** The panel and MCP call the same operations, with the same permissions,
  validation and audit log.
- **Safe to hand to an agent.** Changes are versioned and can be undone. Risky ones wait as drafts for a person.
- **Every language, both directions.** RTL and LTR, translated content, Persian digits, Jalali dates.
- **Fast by default.** Performance budgets are release criteria.
- **Pluggable.** Payment, messaging, shipping, storage and product feeds are drivers.
- **Self-contained.** One shop per install: one app container and Postgres. No required third-party
  service at runtime.

## Stack

Nuxt (Vue, TypeScript) for storefront, admin, API and MCP; PostgreSQL for data and background jobs.
The reasons are in [decision 0001](docs/decisions/0001-own-core.md).

## Documentation

| Document | Contents |
|---|---|
| [Roadmap](ROADMAP.md) | Milestones and what counts as done |
| [Features](docs/features.md) | Scope of 1.0, later, and not planned |
| [Architecture](docs/architecture.md) | Structure, data rules, order flow |
| [MCP](docs/mcp.md) | What agents can do, and the safety model |
| [Connecting an agent](docs/connecting.md) | Claude, Claude Code and other agents |
| [Theming](docs/theming.md) | Themes, palettes, dark mode, sections |
| [Performance](docs/performance.md) | Budgets, loading and motion rules |
| [Drivers](docs/drivers.md) | Payment, messaging and other integrations |
| [Running a server](docs/deployment.md) | Install with Docker, HTTPS, backups, upgrades, when something is wrong ([فارسی](docs/deployment.fa.md)) |
| [Languages](docs/languages.md) | Translation, RTL, numbers, dates, money |
| [SEO](docs/seo.md) | Search, feeds and campaigns |

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [فارسی](README.fa.md)

## License

[MIT](LICENSE)
