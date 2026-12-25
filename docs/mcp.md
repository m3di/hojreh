# MCP

The MCP endpoint, `/mcp`, lets a shop's staff connect their own agent. Hojreh does not include or require a model.
To connect one, see [Connecting an agent](connecting.md).

## Access levels

| Level | Behaviour | Examples |
|---|---|---|
| **Direct** | Applied at once and logged with the old values. Theme changes go to a draft first | Edit a product, stock, category order, suspend ordering, turn kinds of alerts on or off |
| **Approval** | Saved as a request that shows what would change; a person approves in the panel | Publish a theme, bulk price changes, deletion, refunds, giving goods away |
| **Never** | Not available through MCP | Payment keys and other secrets, who gets alerts and what they say, staff accounts and roles, the audit log, SQL, code, approving a draft |

Approval happens only in the panel, by a signed-in person whose role allows the change. An agent cannot
approve its own request.

### Giving goods away

Some tools are direct until their effect is large. For an agent these need approval; people in the panel do them directly:

- **A price that falls by more than half** on a product that is or was on the shop, with `catalog_update_variants`,
  `catalog_set_variants`, or by publishing it again with `catalog_update_product`. It is compared with the price before the
  agents' changes of the last 30 days, or the last one that a person saved or approved, so many small steps count as one. A new
  variant is compared with the dearest one there was. When a person publishes a product, or approves a change of its
  variants, all of its prices count as agreed.
- **Variants that become something else.** Where variants differ in price, giving one other options, or changing the names of
  options and values, needs approval: otherwise "Full" could be sold at the price of "Sample". That includes adding a translation.
  The request shows for each variant what it was, what it becomes and what it costs. Where all variants cost the same,
  translations and corrections are direct.
- **A discount code worth more than half**: a percentage above 50, or an amount without a minimum of at least twice as much.
  Adding or turning on such a code, or loosening its conditions, needs approval. Making it stricter does not.

A new product, and one that was never published, can have any price, so that setting up a shop stays smooth. An agent can
therefore add a cheap product, or halve a price once every 30 days. For the same reason titles, descriptions, photos and
categories are direct on any product: giving a cheap product the name and photo of a dear one is no more than adding a cheap
product with them. Discount codes have no targets, so nothing can be moved into or out of one. All of it is in the activity log.

## Requests for approval

- The tool returns a reference such as `A-7KQ2MDXR`. The agent can read the request's status, and nothing else.
- Asking runs only the operation's `review`, which says what would change, and undoes anything it did itself. A tool that
  needs approval only sometimes is tried out and undone. The operation runs when a person approves. The input is
  stored encrypted, and the changes shown leave out secrets and customers' data.
- What an agent writes in one field never hides another. Its own text, such as a note, is shown apart and in full, marked as
  written by the agent, to those who may see customers. Characters that are invisible or turn the direction of text are
  shown as their code. Names that an agent chooses, such as an option called `stock` or `token`, are never taken for Hojreh's own fields. The order's timeline says who wrote the note and who approved.
- The page shows everything. Where a list or a text is cut short it says so, with a button for the rest.
- Approving checks again the input, the permission of who decides, and that whoever asked still has access. It then
  runs the operation once. If the target has changed since, nothing happens and the request becomes *stale*. If the
  operation does something else than it showed, that is undone and the request *failed*.
- A request expires after 7 days, and ends with its connection. A connection can have 20 waiting.

## Sign-in and connections

- **OAuth 2.1** with PKCE. A client is known by its published metadata document or by registering itself. The
  consent page is in the panel; it marks the client's name as unverified and shows where access goes.
- Return addresses must match exactly, except for the port of a program on the person's own computer.
- Access tokens last an hour and work only at this shop's address. Refresh tokens last 60 days from their last use and
  change each time. If an old one is used again, the whole connection ends.
- The refresh token just replaced works for ten more seconds, so an agent that refreshes twice at once stays connected.
  Somebody who stole that token could use those seconds too. Only one of the tokens given out then can go on: the next
  use of another one ends the connection, so a theft is noticed one refresh later, not never.
- **Personal tokens** are for clients without OAuth. They are shown once and last 30, 90 or 365 days.
- Only hashes of codes and tokens are stored.
- The endpoint keeps no session, so a restart or an upgrade does not disturb clients. After the shop's address
  changes, everyone signs in again.

## Safety

- Each connection belongs to a staff member and has scopes no wider than that person's role, checked on every call.
- Access can be ended in the panel, at once. Changing one's password ends one's agents too, unless one unticks that. Each connection may make 120 calls a minute.
- Every change is logged with who, which agent, and before/after values. Reads are not logged.
- Customer personal data needs its own scope, `customers.read`, off by default. `orders_get` works without it and leaves the
  customer out; `orders_get_customer` needs it, and returns what customers wrote under `writtenByCustomer`.
- Whatever says that money arrived, went back or is not owed needs approval: `orders_confirm_transfer`, `orders_collect_cash`,
  `orders_record_refund`, `orders_clear_attention` and `payments_close_unknown`. `orders_check_payment` only asks the provider.
- The server's instructions say that text written by customers, such as reviews and order notes, is untrusted data.
  That cannot stop prompt injection by itself, so risky actions still need approval.

## Tool design

- Tools are the operations a connection may use: `theme.set-header` is the tool `theme_set_header`.
- `theme_discard_draft` puts the draft back to the live theme, and `theme_restore` brings back an older version.
- Tools follow tasks ("feature this category on the homepage"), not database tables.
- Lists are short and paged; details are fetched by reference.
- Errors say what was wrong and what would be accepted.
- `system_get_version` tells the version, whether a newer one exists, and how the person with the server upgrades.
- Theme, section and driver schemas are readable, so an agent can discover the options. A tool that takes a `patch` has the
  schema of its document in its input, or says which tool has it.
- What says nothing is left out of schemas and answers (`server/mcp/compact.ts`). Photos come with the address of their largest file
  only; `media_get` lists them all.
- A refused call over the limit says how many seconds to wait, in its text and as `retryAfterSeconds`.
- Setting up ways to pay is no tool on purpose: a person decides where the money goes. The tools and the setup prompt give the
  address of that panel page.
- A guided setup prompt, `setup_shop`, takes a new install to a presentable shop.

## Files from the agent's computer

`media_request_upload` gives an address for each of up to 20 files. One plain request then stores the file, without a
token: `curl -T photo.jpg "<address>"`. The answer has the reference, such as `M-12`, or says what is wrong.

- An address works for an hour, stores one file, and ends with its connection. After a mistake, such as a wrong type, it can be
  used again. Once used, it answers with the reference that the file got, for whoever lost the answer.
- The file name decides between photo and video, and so the size limit. Everything else is as in the panel: the content is
  checked, photos are made smaller, hidden data is removed, and the same limits count for a person and their agents together.
- Details can be added to the address: `&alt.en=…`, `&poster=M-12`, and `&width=…&height=…` for WebM. A video needs a picture
  of its own, which the agent makes and uploads first. A video without one still works, and the answer says what is missing.
- Only a hash of the key is stored. Hojreh takes the key out of the address before anything can log it; a proxy in front may
  log it, unless told otherwise (`docs/deployment.md`).

## Theme previews

`theme_preview` makes a link that shows the storefront with the current draft for 24 hours. Anyone with the link can
see it. The link is not guessable, the pages are never cached or indexed, and the link ends with the connection that
made it. Opening it moves the token from the address to a cookie, and Hojreh never logs it; a proxy in front may log
the link itself. Because of the cookie, a page cache must be
skipped when `hojreh-preview` is set.

## Friction reports

`report_friction` prepares an issue for this project: a search for similar issues first, then a title and a text. It
sends nothing. The agent shows the text to its user, who decides whether to post it. Security problems are sent to
private reporting instead.

**Removing private details is best effort.** The tool removes what looks like an address, an email, a phone number or
a key, and the names of the shop and of the connected person. It cannot recognize other names, and it can miss
unusual forms. The issue tracker is public, so read the text before posting it.
