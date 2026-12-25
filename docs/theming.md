# Theming

Customization is bounded on purpose: many well-designed options that combine freely, rather than free
HTML and CSS. Any allowed combination must work on mobile, in both directions, in light and dark.

| Layer | What changes | Who |
|---|---|---|
| 1. Style | Palette, fonts, radius, density, shadows, buttons, image ratio | Panel, MCP |
| 2. Variants | Header, footer, product card, product page, category page, basket | Panel, MCP |
| 3. Composition | Add, remove, order and configure page sections | Panel, MCP |
| 4. Code | New sections, variants and themes | Developers, by deployment |

Checkout takes layer 1 only. Its structure is fixed.

## Themes

A theme is a preset across layers 1 to 3. `theme.apply-preset` puts one into the draft. Products, sections, their texts,
the footer text and the links stay; only an empty homepage gets sections to start from. `keepColors` keeps the palette too.

- **Minimal:** whitespace and large photos
- **Bazaar:** dense, offers up front
- **Bold:** strong color and large type
- **Classic:** calm and warm, with hand-drawn headings and scalloped edges

## Sections

| Type | Shows |
|---|---|
| `hero` | Heading, text, buttons and up to two photos or videos, beside the text, below it or as a cover |
| `banner` | A message on a colored block, with a photo and buttons |
| `category-tiles` | Categories as arches, circles, scalloped or plain tiles, with their photo, a line drawing from a fixed set, or else their first letter |
| `product-row` | The newest products, those of a category, or chosen ones, as a grid or a row that scrolls |
| `product-spotlight` | One product, whose photo changes with the chosen color or other option, or with a list of labelled photos (`looks`) for what is no variant |
| `video-strip` | Short vertical videos, each with a product or caption |
| `trust-badges` | Short promises, such as delivery and returns, each with an icon from a fixed set |
| `questions` | Questions that open to show their answer |
| `rich-text` | A heading and paragraphs |

Settings name products, categories and media by reference: `P-12`, `C-3`, `M-7`. A write refuses a new reference to a
product or category that does not exist. One that is deleted or hidden later is left out of the page, and a
section with nothing left to show disappears; a preview says so instead. Buttons and links take a reference, a
path in the shop such as `/products?max=5000000`, or an https address.

The server sends visitors only the settings that a section's definition lists as `shown`. References and links are never
among them: their targets are looked up first, so nothing unpublished appears in the page's source.

Many sections take a `tone`, a pair of background and text from the palette, so that text stays readable on any of them.

## Pages and links

About, Contact, Shipping and similar pages are made of the same sections, with a title, address and search texts per
language. `pages.create` and `pages.update` change a draft; `pages.publish`, `pages.unpublish` and `pages.delete` need an
approval. A changed address redirects once it is published.

`theme.set-links` sets up to 8 links in the header and 16 in the footer, in order. A link leads to a page (`T-2`), category,
product, path in the shop or https address, and takes the target's name when it has no text of its own. Links to something
deleted or unpublished are left out until it is there.

`footerColumns` replaces the footer's categories and shop pages with up to four columns of the shop's own. `/order`, where
customers find their order, is worth keeping among them.

### Trust seals

`footerSeals` holds up to four seals, such as eNAMAD's or that of a payment provider. Their code is never taken as HTML: a
seal is a link and an image address, both https and validated, or an uploaded picture. A seal that only exists as a script
cannot be used. These images are the only thing the shop loads from elsewhere, and only when they come near the screen. Whoever
serves them then sees the visitor's internet address; use an uploaded picture where that matters.

eNAMAD looks at the referrer, so the link and the image carry `referrerpolicy="origin"` and the link is never `noreferrer`.
Expect its image only on the domain that was registered. We could not reach official documentation for this; it follows what
others report. If its check wants the code letter by letter, or a meta tag to prove the domain, that is not covered.

## Header, cards and product pages

- `header.modeButton` adds a button for light and dark while `style.mode` is `system`.
- `header.phoneMenuButton: false` hides the menu button on phones while `mobileBar` is `tabs`. The checkout has no such bar,
  so the button is back there.
- `cardButton: round` puts a small button beside the price instead of a wide one below it.
- `newBadgeDays` marks products as new for some days after they were first published. Sold out and reduced come first.
  After an import that is every product, until the days are over.
- `productFacts` and `productBlocks` stand on every product page. They are loaded there only, and only when there are any.

## Photos

Each photo may have a focus point (`media.update`, or a tap in the media library). Every crop keeps it in view: cards, tiles,
openings, the menu and posters. A video uses its own, or else that of its poster.

## Palette

The admin picks a brand color, an optional accent and a neutral tone. Light and dark scales are
generated from them in a perceptual color space (OKLCH).

- Components use roles (`surface`, `text`, `primary`, `sale`, `danger`), never raw colors.
- Text pairs must meet WCAG AA contrast. A failing shade is adjusted, and the admin is told.
- Roles can be overridden separately for light and dark, with the same check.

## Dark mode

Available in storefront and panel from the start. A shop chooses light, dark, or system with a toggle.
The right mode is set before first paint, so there is no flash:
the visitor's choice is a cookie, and cached pages are kept per mode. Shops can add a dark logo, and product
photos sit on a soft tile.

## Publishing

Edits go to a draft with a [preview link](mcp.md#theme-previews). Publishing creates a version, and any version can be
restored: it is copied to the draft, then published like any other change.
