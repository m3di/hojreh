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
any other way, so rules cannot differ between them.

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
