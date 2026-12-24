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
