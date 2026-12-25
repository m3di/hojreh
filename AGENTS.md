# Working in this repository

Read the document in `docs/` for the area you are changing. If code and document disagree, fix one of them
in the same change.

- All writes go through operations (`docs/architecture.md`). The panel and MCP never touch the database directly.
- Money is an integer with a currency. Payment results are verified on the server and applied once.
- MCP never exposes secrets, staff accounts, SQL or code, and never approves drafts.
- Use logical CSS properties and color roles, never `left`/`right` or raw colors in components.
- No hard-coded interface text: add it to the Persian and English message files.
- Reserve space for anything that loads late. Animate only `transform` and `opacity`.
- No runtime dependency on a foreign service: fonts and assets are self-hosted.
- This repository is public. Never commit credentials, private hostnames or customer data.
- Never log an error object from the database: it carries row values. Throw it, and the runner logs its safe parts.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Dev server on port 5173, with its own PostgreSQL unless `DATABASE_URL` is set |
| `npm run lint` / `npm run typecheck` | ESLint / types of the app, server, scripts and tests |
| `npm test`, `npx vitest run tests/server/auth.test.ts` | All tests, or one file |
| `npm run build && npm run smoke` | Build, then use the built server over HTTP on a new database |
| `npm run upgrade -- --from-commit <commit>` | Upgrade a filled shop from that commit to this build, go back, back up and restore. Needs PostgreSQL 18's client programs |
| `npm run release -- <version>` | Prepare the files of a release. Does not commit or tag (`CONTRIBUTING.md`) |

## Layout

| Path | Contents |
|---|---|
| `server/operations/<area>/` | Operations. Each area exports a list that `server/operations/index.ts` joins |
| `server/db/` | `migrations/*.sql` (source of truth), `schema/<area>.ts` (typed view), migration runner |
| `server/drivers/<kind>/<id>/` | Drivers, listed in `registry.ts`; interfaces in `types.ts` |
| `server/alerts/` | Messages to staff: which events, their words, sending and connecting a chat |
| `server/auth/`, `server/security/` | Sessions, setup, passwords, OAuth, connections; encryption, redaction, rate limits |
| `server/backup/` | Backups, and the command `hojreh` of the image. Imports only Node's modules, `pg`, and what `nuxt.config.ts` copies |
| `docker/`, `compose.yaml` | Parts of the image, and what a server runs. The guide is `docs/deployment.md` |
| `server/mcp/` | MCP endpoint, instructions, setup prompt, friction reports. Tools come from the operations |
| `server/runtime.ts`, `server/http.ts` | Services of the running server; helpers for routes |
| `server/api/`, `routes/`, `middleware/`, `plugins/` | Thin HTTP layer |
| `shared/` | Code for server and browser: theme, palette, settings, money, digits, `permissions/<area>.ts` |
| `app/` | Vue app. `pages/[lang]/` is the storefront, `pages/panel/` the panel, `sections/<type>/` page sections |
| `app/navigation/<area>.ts` | Links in the panel's menu |
| `app/forms/` | Forms made from JSON schemas, and the logic of the product form, free of Vue |
| `i18n/<language>/{shop,panel}/<area>.json` | Interface text. Panel text is never sent to the storefront |
| `tests/app/` | Tests of the panel's logic and texts, typechecked with the app |
| `tests/contracts/` | What every driver of a kind must pass |

Shared lists are split by area, so parallel work stays in separate files: `core`, `theme` (with content),
`catalog`, `media`, `mcp`, `orders`, `payments`. Every area file is already listed in its `index.ts`.

## How to add

- **An operation:** `defineOperation` in its area, and add it to the area's list. The panel calls it with
  `useOperation()('area.verb', input)`; no route is needed. Mark secret inputs with `secretField()` and customers'
  data with `personalField()`; name things with `referenceField('P')` and `toReference()`; use `ctx.markSecret()` for a secret that is not in the input, and `personal()`
  around a customer's data in an audit entry whose field has another name. Personal data is never found by its value.
  Every operation that is not `never` is also an MCP tool: write its description for an agent, and set
  `destructive: false` on a write that loses nothing. An `approval` operation declares
  `review()` and has a case in `tests/server/approval-contract.test.ts`. A `direct` write that is
  sometimes too large for an agent alone declares `needsApproval`.
  A write with a personal field has a case in `tests/server/private-data.test.ts`.
  Every write has a name for people as `panel.operation.<name>`, and every `details.reason` or zod `params.reason` a text as
  `errors.reason.<reason>`. `tests/app/texts.test.ts` finds missing ones.
- **A table or column:** a new file `server/db/migrations/YYYYMMDDHHMM_what.sql`, and the same in
  `schema/<area>.ts`. Never edit a migration that was released, and never remove, rename or forbid what the last release does
  without a `-- safe since` comment (`docs/architecture.md`, "Changing the database").
- **A setting or theme option:** a key with a default. Renaming or removing one needs a new document version
  and a step in `migrations` (`shared/documents.ts`).
- **A permission:** in `shared/permissions/<area>.ts`, with the roles that have it besides the owner, and its name
  for the consent page as `panel.scope.<permission>`.
- **A text for an option:** the panel draws the forms of sections, theme options and drivers from their schemas
  (`app/forms/`). Name fields as `panel.field.<key>`, choices as `panel.option.<key>.<value>` and sections as
  `panel.section.<type>` with `.text`. `app/composables/useFieldText.ts` tells how to name one place only.
- **A section:** a folder in `app/sections/`, listed in `areas/content.ts` or `areas/catalog.ts` and in the
  `.components.ts` file beside it.
- **A panel page:** `app/pages/panel/…`, with a link in `app/navigation/<area>.ts`. Forms use `useEditor`, which handles
  unsaved changes, conflicts and double submits. Give each page's `useAsyncData` its own key: pages overlap while one opens.
- **A driver:** its folder, a line in `registry.ts`, and a test that calls the contract of its kind.
- **An endpoint without cookies** (MCP, provider callbacks): list its path in `COOKIELESS` in
  `server/middleware/2.security.ts`, or cross-site protection refuses it.
