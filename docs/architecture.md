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
request waits, such as stock, are listed in `volatile` as exact places (`variants.*.stock`), and
references of new things in `newReferences`; `facts()` adds a summary, titles and notes for the person who decides.
`tests/server/approval-contract.test.ts` needs a case for every such operation. They cannot have a `prepare()`.
A `direct` write can instead declare `needsApproval`, which looks at what `run` recorded, in the same transaction. Its
request shows a trial of `run` that is undone, so there is no second description to keep equal.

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

**Sent twice.** An answer can get lost after the change was saved, and whoever sent it tries again. `run(operation, input,
actor, { requestId })` makes that safe for any write. The id is 22 to 100 random characters, made by the caller for one
intention and sent with every attempt; over HTTP it is the `Idempotency-Key` header of `/api/panel/operations/*` and `/api/panel/media`.
- The id is written to `requests` at the start of the write's own transaction. Both are saved or neither, so a refused or
  failed write can be tried again with the same id. Two attempts at once wait for each other.
- A repeat gets the stored answer (its JSON form) and changes nothing. Permission is checked first, every time.
- The same id with another operation or input is refused: `conflict`, `request_id_reused`, with what was `saved` before.
  The panel ties an id to the open form, not to its content, so a person who changed something after a lost answer learns
  that the first attempt was done (`app/utils/attempts.ts`).
- An id belongs to one staff member or connection. Visitors share one owner, which is why ids must be unguessable.
- An answer with a secret in it is not stored. The repeat is refused with `already_done`. The table holds only hashes of
  the id and of the input. Answers are stored as they are, so do not return more personal data than needed.
- `server/cleanup.ts` deletes rows after a day. Reads and nested runs ignore the id.

**Personal data.** Audit rows outlive orders and customers, so they hold no phone numbers, names or
addresses. Fields marked with `personalField()`, and values wrapped in `personal()`, are recorded only
as `[personal]` or `[personal, changed]`.

## Data rules

- **Money** is an integer in the currency's smallest unit, with the currency beside it. Never a float.
- **Orders are snapshots.** Names, prices, tax and addresses are copied at purchase, so later edits do
  not change history.
- **Stock** changes through recorded movements (`moveStock`), with a reason, and is never overwritten: a count of
  the shelf is refused if stock changed since. Checkout reserves stock with an expiry, in a transaction.
  Everything visitors see about stock uses `sellableStock`, which leaves out what is held for unfinished orders.
- **Categories** nest three levels. Changes to the tree take a lock on its table, so a move cannot break the limit
  or make a loop. A hidden category also hides what is below it; its products stay reachable.
- **Options** such as `color` and values such as `red` have the same key in every product, so lists filter by them.
- **Times** are stored in UTC and formatted for the shop's calendar and time zone.
- **Addresses** (slugs) belong to one product or category for good. An old one points to the thing itself, not to
  the next address, so redirects have no chains or loops. A product that was never public gives its old ones back.
- **References** such as `P-142` or `home/section-3` are short, stable and visible in the panel, so a
  person can name a thing to their agent. Products are `P-`, variants `V-`, categories `C-`, media `M-`.

## Changing the database

Migrations run at start, in one transaction. A release only adds to the database, so that the version before it still runs
after a rollback. What is no longer used goes in a later release: first release a version that does not use it, then remove
it with a comment right before **each** such statement. It names the oldest finished release that can live with it, and why:

```sql
-- safe since 0.2.0: products.old_name is unused
alter table products drop column old_name;
```

`tests/server/releasing.test.ts` refuses, without that comment, everything that drops, renames, moves or deletes, changes a
type, or makes writes fail that worked before: required columns, checks, unique indexes, foreign keys, triggers. It also refuses
every edit of a migration listed in `server/db/released.json`, which preparing a release fills. Tables that the same file
creates are free. Before the first finished release only that last rule counts. The test reads the text of a statement, so
it cannot see a changed meaning; `scripts/upgrade.ts` finds that only for what it uses.

The table `app_version` holds the version that runs, the one before, and the oldest that can: the newest `safe since` that was
applied. `server/db/migrate.ts` creates it, not a migration. An older version refuses to start and changes nothing.
Releases from before that table do not look at it. The notes of a release end with the same limit, which the update check reads.

**PostgreSQL itself** stays at 18 in `compose.yaml` and in the image, which has `pg_dump` and `pg_restore` of that version.
Another major version cannot read the files, and an upgrade never replaces `compose.yaml` on a server, so `latest` cannot change
it. Moving to one needs a release with steps of its own: export with the old version, start the new database on an empty
volume, restore. The image must then work with both.

## Backups

`server/backup/` saves the database with `pg_dump` and the uploads as hard links. Files are stored before the row that names
them, deleted after it, and never change, so those linked right before and right after the moment that the dump shows
are all it needs. A checksum per file is kept, because a hard link shares any damage with the original. An automatic backup
is marked until its upgrade is saved, and only then do older ones go. All this runs in the server before an upgrade,
and as the command `hojreh` from its source beside the built server, so it imports only Node's own modules, `pg` and
the files that `nuxt.config.ts` copies. A restore replaces the database in one transaction. `HOJREH_SECRET_KEY` is not in a
backup; a fingerprint of it is, so that a wrong key is noticed.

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
- The panel sends a file as the body of `POST /api/panel/media`, and an agent to an address that works once (`docs/mcp.md`). A new
  path for uploads needs its limits in `server/request-limits.ts`, `compose.yaml` and the nginx example. Agents also import from a public https address: each
  hop is checked, and the connection uses the very address that was checked, never a private one.
- An item in use by a product, variant, category, video, the theme's draft or live version, or the settings cannot be
  deleted. Documents name media as a text that is exactly the reference (`"M-12"`), which is how their use is found.
  Older theme versions do not count, so that a photo can always be removed; restoring one lists what is missing.

## Order and payment flow

1. The basket is a row in the database, found by a random cookie of which only a hash is stored. Prices, stock, limits
   and discounts are worked out again for every answer. The visitor has to see a change before they can order.
2. `checkout.place` creates the order with copies of everything and holds the goods, in one transaction. The page makes a
   random key for each order, and the same key gives the same order again.
3. An online payment has three steps, in `server/payments.ts`: its row is stored, the provider is asked with no
   transaction open, and the reference is stored. Only then does the customer get the address to pay at.
4. On return, the shop asks the provider about the stored reference and amount. Nothing in the address is read except the
   random token that names the payment.
5. `payments.settle` applies the answer once, with the order locked. An answer that is not clear, such as a timeout,
   changes nothing: a job asks again. Before each question, `payments.claim` decides whether the money may be taken: only
   for an order that still wants it, and for one payment of it at a time. Otherwise the shop only looks.
6. When the time for paying is over, the provider is asked once more before the goods are released. While the customer is
   still at the bank or the provider is silent, they stay held for up to an hour longer.
   An order that ends or is cancelled with an open payment is marked. `payment-open` is the quiet mark: the provider says
   that nothing was paid and has not closed the payment, which happens when a customer just leaves the page. It has its own
   list and is not counted as a warning. `payment-unclear` is the warning: the provider said that the customer paid,
   contradicts itself, or could not be asked. Either mark can turn into the other as answers come. The provider is asked for
   60 days more, and staff can ask at any time with `orders.check-payment`. The mark goes with a definite answer, or when a
   person states the outcome. Once the provider has said "paid" (`payments.unneeded_at`), only "given back" or "taken" is a
   definite answer, and nobody can close the mark with "nothing was paid".
7. A payment that arrives after that is still recorded. The order goes on if the goods are there. Otherwise, or when staff
   had cancelled it, it is marked for staff (`attention`), and stock never goes below zero.

A customer who enters the reference of a transfer has the goods held for three more working days (`selling.hold.checkDays`,
`selling.workingDays`, in the shop's time zone). If staff have not looked by then, the goods are released and the order stays
open with `transfer-check`. A transfer that arrives after the order has ended takes the same way as a late payment.

The rule behind all this: a payment that may have been made never ends without a definite answer or a mark. Marks about money
(`MONEY_ATTENTION` in `shared/orders.ts`) only go with a refund, a payment or a stated resolution.

A way of delivery has a price of its own (`fixed`, where 0 means free), or the carrier collects it at the door (`collect`, in Iran
پس‌کرایه). The shop does not know that price, so it is never part of a total, and every place says so instead of showing 0.

Unpaid orders hold goods, so one phone number can have three open at a time, and one internet address can place 30 without
payment within 24 hours (`selling.limits`). Orders to be paid on delivery count for the phone only: mobile carriers share addresses. Only a keyed hash of the address is stored, for a day. IPv6 counts by /64. Private addresses
are not counted: behind a proxy, set `HOJREH_TRUST_PROXY=true`, or this limit does nothing.

Payment state and fulfilment state are separate: an order can be paid and cancelled, or sent and not yet paid. Refunds are
sent by a person and only recorded here. A customer follows an order through a link whose key is made from the order number
and the shop's secret key, so changing that key ends all such links. Secrets of
drivers cannot be read then either: they count as not set, stay in the database in case the old key returns, and the panel
says what to do. The page shows neither the whole phone number nor the street.
The server takes the key out of the address before anything can log it, but a proxy in front may log whole addresses.

Locks are taken in the order basket, order, payment, discount, products, variants by id. Stock and what is held are read in a
query after the one that locks: a query that waited for a lock still sees reservations as they were before.

## Background jobs

Payment checks, the daily comparison with the provider's list, the end of unpaid orders and the cleanup of baskets run as Postgres-backed jobs (`server/jobs/`), as do
alerts to staff; feeds will. They are tried again after a failure, without giving up. A job is queued in the same transaction as the change that caused it.
A worker has a job for two minutes: if it stops, another one takes over, so a job can run twice and must not mind. Its
data holds references only.

Alerts (`server/alerts/`) are the exception to never giving up: they end after a day. `saveOrder` works out from each change of an order
whether staff want to know, so no place can forget it. Only a job is written there: the order never waits for a messenger.
