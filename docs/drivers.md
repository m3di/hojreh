# Drivers

Outside services sit behind one interface per kind. A driver is one folder that contains:

- **a manifest:** id, name, capabilities and a settings schema, with secret fields marked
  (`alwaysOn` for one that works without settings and cannot be turned off, `testOnly` for one that is not for real sales)
- **the implementation** of its kind's interface
- **a pass of the shared contract tests** for that kind

The panel's settings form and the MCP description are generated from the schema. Secrets are stored
encrypted, entered only in the panel, and never returned.

| Kind | Responsibilities | Planned for 1.0 |
|---|---|---|
| Payment | start, verify, refund if supported | Zarinpal, manual transfer, cash on delivery, test |
| Messaging | send, delivery status if supported | Android phone, one commercial SMS provider, email, log |
| Shipping | rates, tracking link | flat, by weight, free over an amount |
| Storage | put, get, delete, public URL | local disk, S3-compatible |
| Feed | product export | Torob, Google |

A payment driver's `verify` says `failed` only when the provider said so, and throws when it could not find out: the shop then
asks again instead of cancelling a paid order. Once the provider has said that the customer paid, it answers `unclear` for
whatever goes wrong while taking the money, and `failed` only counts after that with `returned`. Amounts are in rials, and a driver tells its provider so.

- **Zarinpal** follows version 4 of its documented API. After its inquiry says PAID or VERIFIED, every other answer to the
  verification is unclear, also -51 ("not paid"). It is tested only against a stand-in on the same machine
  (`tests/support/zarinpal.ts`). Try a small real payment before opening a shop.
- **Manual transfer** shows a card number or IBAN. The customer enters a reference, and staff confirm the money. A reference
  can also be sent for an order that has ended.
- **Test** only pretends, and **Zarinpal's sandbox** moves no money. A real shop refuses both unless
  `HOJREH_TEST_PAYMENTS=true`, and their orders are marked as tests in the shop, the panel's data and MCP (`test`).

A driver whose `verify` takes the money also has `look`, which only asks. The shop uses it when an order does not need the
money any more: it was cancelled by staff, or paid with another payment. `listUnconfirmed` gives the provider's own list of
payments that were made and never confirmed. The shop compares it with its own once a day.

### What Zarinpal's documentation leaves open

Hojreh relies on none of these. Each needs a look with a real account before a shop opens:

- **When unconfirmed money goes back**, and how. The shop asks for 60 days, once a day after the third.
- Whether a status is final: `FAILED` could become `PAID`, so refusals are asked about again for 12 hours. How long a session
  stays `IN_BANK`, or can be paid at all, is not said either.
- How long an authority can be asked about, and whether `-54` or `-55` can come for one that was valid before. For a payment
  that this shop started, `-50`, `-53`, `-54` and `-55` count as "not known", never as "not paid".
- That `auto_verify: false` holds for every kind of merchant account.
- `unVerified` lists at most the last 100. Its order, the time it covers and the unit of its amounts are not said, and the shape
  of `authorities` differs between the text and the sample. So amounts from it are only shown, never counted.

Missing capabilities are declared. If a payment driver cannot refund, the panel records a manual refund.

## Android SMS

The aim is to send through the shop's own SIM, using the open source
[SMS Gateway for Android](https://docs.sms-gate.app/) with Hojreh acting as its
[custom gateway](https://docs.sms-gate.app/getting-started/custom-gateway/). The phone connects out to
the shop, so it needs no public address.

**Open question:** how quickly the app collects messages without Google push. If it is too slow for
login codes, we will write a small companion app.

- Messages have an expiry, so an old login code is never sent late.
- The panel shows when the phone last connected, and warns when it goes quiet.
- An optional fallback driver takes over for urgent messages.
- Sending is rate limited to protect the SIM.
