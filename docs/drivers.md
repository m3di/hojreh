# Drivers

Outside services sit behind one interface per kind. A driver is one folder that contains:

- **a manifest:** id, name, capabilities and a settings schema, with secret fields marked
  (`alwaysOn` for one that works without settings and cannot be turned off, `testOnly` for one that is not for real sales)
- **the implementation** of its kind's interface
- **a pass of the shared contract tests** for that kind

The panel's settings form and the MCP description are generated from the schema. Secrets are stored
encrypted, entered only in the panel, and never returned.

A setting that decides which server the secrets are sent to, such as the address of an API, is marked with `secretsGoTo()`. When it
changes, also back to its default or while the driver is off, `drivers.configure` refuses until every stored secret is entered again in the
same change, and the panel asks for them. Otherwise whoever may change an address could have the stored secrets sent to themselves.

| Kind | Responsibilities | Planned for 1.0 |
|---|---|---|
| Payment | start, verify, refund if supported | Zarinpal, manual transfer, cash on delivery, test |
| Messaging | send, delivery status and connecting a chat if supported | Telegram (built), Bale, Android phone, one commercial SMS provider, email, log |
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

## Telegram

Tells staff about orders, through a bot of the shop's own. The panel's page **Alerts** has the steps. `server/alerts/` decides what is
sent and when, and knows nothing about Telegram; the driver (`server/drivers/messaging/telegram/`) knows nothing about orders.

- **What a message says.** The order's number, the amount, how many items, the kind of payment and a link to the panel. The customer's
  name, the city and the goods only where a person turned that on for the recipient. Never the phone number, the address or the
  customer's own link. No `parse_mode`, and addresses, phone numbers, @names and /commands in typed text are broken so that Telegram makes no links of them.
- **Kinds**, for each recipient: money that needs attention, a transfer that the customer says was sent, new orders (online ones once
  they are paid), low stock after a sale. One event is one message, also when several kinds fit.
- **Connecting.** `connect` is for a messenger whose recipients cannot be typed in. The shop makes a link with a code that works once,
  for ten minutes, and stores its hash. Only while one is open does it ask `getUpdates`, so Telegram never has to reach the server.
  Everything else that people write to the bot is dropped and not answered. A bot with a webhook, or that another program reads, cannot be used.
- **Sending.** The event queues a job in its own transaction, and one worker at a time talks to Telegram, so a slow one never holds up
  payments. After a failure all sending pauses, 10 seconds at first and then up to 15 minutes, or as long as `retry_after` says.
  More than five waiting messages, or several older than an hour, become one that sums them up. After a day they are given up.
- **Twice or never.** `sending` is stored before the request. If the answer was lost, or the server crashed before saving it, nobody
  can know whether the message arrived: Telegram has no key to ask with. It is sent again and says that it may be a repeat.
- **Stopping.** On SIGTERM no other message is begun. The request that runs ends within its limit of 10 seconds, well inside
  `stop_grace_period`, and is saved, so a restart neither loses nor repeats an alert.
- **Failures** are a `MessagingError`, whose text is always our own: the token is in every address, so neither errors of the network nor
  the words of the answer are passed on. A chat that is gone (`gone`: blocked, removed) gets no more messages until a test message
  arrives or it connects again. Any other 400 or 403 for a message (`refused`), such as a closed topic, is that chat's problem alone:
  staff see it, its messages wait for up to a day and are tried again with growing pauses, and the others go on.
- **Limits.** Telegram allows a group 20 messages a minute. The shop sends at most 15 and joins the rest in one message, which leaves room
  for test messages. A 429 pauses all chats: the answer has only `retry_after` and does not say whether the chat or the whole bot has sent
  too much. At most an hour is waited before one message tries again.
- **Length.** A message has at most 4096 characters. The list of goods gets shorter to fit; the link at the end always stays.
- **The address of the API** can be changed for servers that cannot reach Telegram: https only, checked like the addresses of imported photos,
  and never a private one. A stored token never goes to another address: it has to be entered again with it. Telegram's own name leading to a private address counts as "not reachable", because filters answer that way.
- **Agents** see whether alerts work and turn kinds on and off. They do not see names, and cannot add a chat, turn on details or read the token.

It follows Telegram's documentation as we know it and is tested only against a stand-in on the same machine
(`tests/support/telegram.ts`, `HOJREH_TEST_TELEGRAM_URL`). Not yet seen with the real one: the words of its refusals, which decide
whether a chat counts as gone or as refusing, what a closed topic answers, messages of anonymous administrators, and how `startgroup` behaves in groups with topics.

A copy of a shop that runs with the same `HOJREH_SECRET_KEY` writes to the same chats. Turn alerts off there.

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
