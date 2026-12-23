# Architecture

One Nuxt application serves the storefront, admin panel, HTTP API and MCP endpoint. PostgreSQL holds
the data and the job queue. Media goes to a storage driver (local disk or S3-compatible).

```
 storefront    admin panel    MCP    webhooks / callbacks
      \             |          |            /
       +------------ operations -----------+
         validation · permissions · audit · versions
                        |
          domain modules          drivers
   catalog, content, theme,       payment, messaging,
   basket, orders, customers      shipping, storage, feeds
                        |
              PostgreSQL (data + jobs)
```

## Operations

Every change is an *operation*: a named function with an input schema, a required permission, a risk
level and a handler. The panel and MCP tools are both thin callers. No surface writes to the database
any other way, so rules cannot differ between them. Signing in is the one exception: operations
depend on it, so `server/auth/` manages sessions, OAuth and its tokens, and records each sign-in, new connection and
ended connection in the audit log.

**Approval.** An operation with risk `approval` also declares `review()`: what it would change, without changing it.
A request stores that. Approving runs `review()` again and refuses if the answer differs, then runs the operation in the
same transaction and compares what it recorded with `ctx.audit()`. So both return the same entries, `review()` takes the
same locks as `run()`, and neither puts times, random values or new ids in them. Fields that may change while a
request waits, such as stock, are listed in `volatile`; `facts()` adds a summary and titles for the person who decides.
`tests/server/approval-contract.test.ts` needs a case for every such operation. They cannot have a `prepare()`.

**After the commit.** `ctx.afterCommit()` runs work once the change is saved, and not at all if it was
rolled back: calls to other services, deleting files, anything slow. Its failure is logged and never turns
the saved change into an error. It is not durable: a crash right after the commit loses it. Payments and
messages therefore also need a stored state or a job, written in the same transaction, to continue from.

**Before the transaction.** An operation's `prepare` does slow work that needs no database, such as a download
or making smaller images, so that it holds no connection. `ctx.afterRollback()` removes what it stored when
the operation fails. A crash in between, or a connection lost during COMMIT, can leave a file that nothing refers
to, never a row without its file.

**Collisions.** Changes lock rows in a fixed order: products, then variants by id. If two transactions still block
each other, PostgreSQL ends one, and the runner calls `run` again, up to five times. `prepare` is not repeated.
Reads see one state of the database from start to end.

**Personal data.** Audit rows outlive orders and customers, so they hold no phone numbers, names or
addresses. Fields marked with `personalField()`, and values given to `ctx.markPersonal()`, are recorded only
as `[personal]` or `[personal, changed]`.

## Data rules

- **Money** is an integer in the currency's smallest unit, with the currency beside it. Never a float.
- **Orders are snapshots.** Names, prices, tax and addresses are copied at purchase, so later edits do
  not change history.
- **Stock** changes through recorded movements (`moveStock`), with a reason, and is never overwritten: a count of
  the shelf is refused if stock changed since. Checkout reserves stock with an expiry, in a transaction.
  Everything visitors see about stock uses `sellableStock`, which is where reservations will be subtracted.
- **Categories** nest three levels. Changes to the tree take a lock on its table, so a move cannot break the limit
  or make a loop. A hidden category also hides what is below it; its products stay reachable.
- **Options** such as `color` and values such as `red` have the same key in every product, so lists filter by them.
- **Times** are stored in UTC and formatted for the shop's calendar and time zone.
- **Addresses** (slugs) belong to one product or category for good. An old one points to the thing itself, not to
  the next address, so redirects have no chains or loops. A product that was never public gives its old ones back.
- **References** such as `P-142` or `home/section-3` are short, stable and visible in the panel, so a
  person can name a thing to their agent. Products are `P-`, variants `V-`, categories `C-`, media `M-`.

## Media

- The type is detected from the content. Names and content types are ignored, and SVG is refused.
- Images are decoded, turned upright and stored as WebP in up to five widths, with a tiny placeholder. Nothing else
  in the file survives, such as its location. AVIF would be about a quarter smaller for three times the work.
- MP4 and WebM videos are not encoded again. Everything but picture and sound is overwritten in place: location, device,
  times, titles, and extra tracks such as the positions that action cameras and drones record. Nothing moves, so
  playback is unchanged. Notes that a camera hides inside the picture stream itself are not looked for. Size and length
  are read from MP4; WebM needs them as input. A poster is an image of its own.
- A file waits on disk, not in memory. Six files are received at a time and two images unpacked; more wait in a line
  of limited length, and then `rate_limited` says when to try again.
- The panel sends a file as the body of `POST /api/panel/media`. Agents import from a public https address: each
  hop is checked, and the connection uses the very address that was checked, never a private one.
- An item in use by a product, variant, category, video, the theme's draft or live version, or the settings cannot be
  deleted. Documents name media as a text that is exactly the reference (`"M-12"`), which is how their use is found.
  Older theme versions do not count, so that a photo can always be removed; restoring one lists what is missing.

## Order and payment flow

1. Checkout validates the basket again on the server, creates the order and reserves stock.
2. The payment driver starts a payment and returns where to send the customer.
3. On return, the server verifies the payment with the provider. The browser's word is never enough.
4. The result is applied once, however many times the callback arrives.
5. Unfinished payments are checked by a job before their reservation is released. A payment confirmed
   after that point is flagged for staff.

Payment state and fulfilment state are separate: an order can be paid and partly shipped.

## Background jobs

Messages, feeds, payment checks and scheduled promotions run as Postgres-backed jobs
with retries. A job is queued in the same transaction as the change that caused it.
