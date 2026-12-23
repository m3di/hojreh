# Prototype plan

The first deployable version: a real shop can be installed, filled, themed through MCP, take orders and be
upgraded in place. It takes a thin slice of milestones 1 to 4 in [the roadmap](../ROADMAP.md); the other
documents still describe the target. Work runs in cycles: build, independent review, fix, then the next.

## In scope

| Cycle | Delivers |
|---|---|
| 1. Foundation | Nuxt app, migrations, operations, staff login, languages, theme tokens, drivers registry, container, CI |
| 2. Shop | Catalog, media, storefront, sections and header variants, panel, MCP with OAuth, friction reports |
| 3. Selling and releases | Basket, guest checkout, orders, manual transfer, cash on delivery, Zarinpal, release and upgrade path |
| 4. Hardening | Security review, upgrade rehearsal, a full shop set up through MCP only |

Later: SMS, customer accounts, reviews, feeds, blog, tax rules, partial shipment, CSV.

## Contracts

**Operations** live in `server/operations/<area>/`. Each declares `name`, `description`, `kind` (`read` or
`write`), `input` (zod), `permission`, `risk` (`direct`, `approval` or `never` for MCP) and `run(ctx, input)`.
One runner checks permission, validates, opens the transaction, runs the handler and writes the audit row with
before/after. The handler names what changed with `ctx.audit()`; a write that does not is rolled back. Reads use
the same runner in a read-only transaction, without an audit row. Panel routes and MCP tools only call the
runner. A `never` operation is not listed by MCP and is refused if called. An `approval` operation called over
MCP becomes a request that a person decides on in the panel ([MCP](mcp.md)); called by an agent in any other way, it
is refused with `approval_required`.

Storefront visitors are an actor too, and may run only operations whose permission is `public`.

**Data.** Drizzle on PostgreSQL. Money is an integer in the smallest unit. Translated fields are JSON keyed by
language. Categories nest at most three levels, enforced in the operation; colour, material and price are filters.
Migrations are hand-written SQL named `YYYYMMDDHHMM_what.sql`, so parallel branches do not collide. A test
compares them with the Drizzle schema.

**Theme** is one validated JSON document covering style, variants and composition, with a draft and published
versions. Unknown keys are rejected, and the schema is readable through MCP. Restoring a version copies it to the draft. Required header options: height
(`compact`, `regular`, `tall`), menu button (`before-brand`, `after-brand`, `end`, `none`), and categories
(`menu`, `inline`, `strip`). Any combination must work on mobile and desktop, in both directions,
except categories in the `menu` without a menu button, which is refused.

**Sections** are one folder each in `app/sections/`: settings schema, component, sample. Prototype set: hero, category tiles,
product row, video strip, product spotlight with variant switch, banner, rich text.

## Friction reports

An agent using MCP or maintaining a server should tell the project when something gets in its way.

- The MCP server's instructions, unexpected errors and the deployment guide all say so.
- A `report_friction` tool returns a prepared issue: a search link for similar issues first, then a title and
  body with version, tool name and error code. It never posts, and the shop holds no GitHub token.
- The issue tracker is public. The tool takes no shop data, removes hostnames, emails, phone numbers and
  tokens it recognizes, and tells the agent to show the text to its user before posting.
- Security problems go to private vulnerability reporting, never to an issue.

## Releases and upgrades

- A `v*` tag builds a multi-arch image on GHCR, tagged with the full version, the minor and `latest`, and
  creates a GitHub release from `CHANGELOG.md`.
- An instance upgrades with `docker compose pull && docker compose up -d`. No other step may be required.
- Migrations run at start under an advisory lock, are forward-only, and only add in the release that needs
  them; removal waits for a later release, so the previous image still runs.
- The app reports ready only after migrating. A failed migration stops the start and leaves the old data intact.
- Theme and settings documents carry a schema version and are migrated on read.
- CI installs the previous release, fills it, upgrades it and checks it.
- The panel shows the running version and whether a newer one exists. The check can be turned off and sends
  nothing about the shop.
