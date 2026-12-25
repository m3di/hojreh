# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions: [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.1] - 2026-12-25

### Fixed
- ChatGPT can connect: an app that prefers a key of its own but also does without is no longer refused

## [0.2.0] - 2026-12-25

### Added
- Alerts: staff get a message in Telegram about new orders, transfers that customers say they sent, money that needs attention
  and low stock, each switched per person or group, in Persian or English. The panel connects a chat with a link that works
  once. Messages name no customer unless that is turned on. The address of the API can be changed for servers that cannot reach Telegram;
  the token then has to be entered again
- Tools for agents to see whether alerts work and to turn kinds on or off

## [0.1.0] - 2026-12-25

### Added
- Design documents and roadmap
- Foundation: operations with permissions and audit log, staff login and first-owner setup, Persian and
  English, theme draft and versions with a contrast-checked palette, driver registry, container image, CI
- Catalog: categories, products with options and variants, recorded stock, permanent redirects, search, filters, bulk
  prices and sample data
- Media: uploads and imports from an address, with responsive images free of hidden data
- Admin panel for phone and desktop in Persian and English: overview with first steps, products, categories, stock,
  bulk prices, media library, theme editor with preview and versions, settings, staff and accounts, driver settings
- Panel pages for the shop's own pages and for the links in the header and footer
- A change that is sent again after its answer got lost is done once
- Agents can send photos and videos from their own computer, to addresses that work once
- Delivery whose price the carrier collects at the door, shown as such everywhere and never added to the total
- Opening hours and links to social networks and messengers in the contact details
- MCP endpoint with OAuth and personal tokens, approvals, connections and activity in the panel, theme previews,
  tools for the header and single sections, a guided setup prompt, and friction reports
- Selling: basket, delivery methods by province, order limits, a pause for the whole shop, discount codes, guest checkout,
  orders with tracking links, payment with Zarinpal, by bank transfer or on delivery, and background jobs
- Panel pages for orders with the next step, packing slip, refunds and notes, for discount codes, for delivery and selling
  settings, and for payment methods; warnings about money in the menu and on the overview; stock held for orders is shown
- A changed `HOJREH_SECRET_KEY` turns payment methods with a secret off and warns the owner, instead of stopping the shop
- `selling.check` says why a shop cannot take orders yet, and `discounts.get` reads one code
- Payments whose outcome is not known stay marked for staff, those merely left open at the bank more quietly, are checked again, and are compared with the provider's list daily
- Releases as an image for Intel, AMD and ARM, with a `compose.yaml` that includes HTTPS, and a guide in English and Persian
- Backups with one command, a backup before every upgrade that changes the database, and a restore, also on a new server
- The panel and agents can see the version and whether there is a newer one
- A point to keep in view for each photo; round basket buttons and a mark for new products; photos to switch in the spotlight;
  line drawings for categories; a button for light and dark; footer columns and trust seals; facts and texts on every product
  page; a section with questions and answers; basket and checkout show a total from the start
- Agents need approval to cut a price by more than half or to make a discount code worth more than half
- Changing one's password also ends one's agents, unless unticked
- Storefront: homepage sections, product lists with filters, category, product and search pages, a category menu,
  the shop's description and contact details, every header combination, four ready-made looks, pages of the shop's own, links in the header and footer, and addresses, structured data and sitemaps for search engines
