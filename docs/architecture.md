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

**Personal data.** Audit rows outlive orders and customers, so they hold no phone numbers, names or
addresses. Fields marked with `personalField()`, and values given to `ctx.markPersonal()`, are recorded only
as `[personal]` or `[personal, changed]`.

## Data rules

- **Money** is an integer in the currency's smallest unit, with the currency beside it. Never a float.
- **Orders are snapshots.** Names, prices, tax and addresses are copied at purchase, so later edits do
  not change history.
- **Stock** changes through recorded movements. Checkout reserves stock with an expiry, in a transaction.
- **Times** are stored in UTC and formatted for the shop's calendar and time zone.
- **References** such as `P-142` or `home/section-3` are short, stable and visible in the panel, so a
  person can name a thing to their agent.

## Order and payment flow

1. Checkout validates the basket again on the server, creates the order and reserves stock.
2. The payment driver starts a payment and returns where to send the customer.
3. On return, the server verifies the payment with the provider. The browser's word is never enough.
4. The result is applied once, however many times the callback arrives.
5. Unfinished payments are checked by a job before their reservation is released. A payment confirmed
   after that point is flagged for staff.

Payment state and fulfilment state are separate: an order can be paid and partly shipped.

## Background jobs

Messages, feeds, image processing, payment checks and scheduled promotions run as Postgres-backed jobs
with retries. A job is queued in the same transaction as the change that caused it.
