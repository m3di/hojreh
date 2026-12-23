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

A theme is a preset across layers 1 to 3. Switching keeps products, content and sections. A setup can
be saved, exported and imported as JSON.

- **Minimal:** whitespace and large photos
- **Bazaar:** dense, offers up front
- **Bold:** strong color and large type
- **Classic:** calm, with serif headings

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
