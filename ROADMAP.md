# Roadmap

Milestones are in build order. There are no dates; each one is finished when its "done when" holds.
The full feature scope is in [docs/features.md](docs/features.md).

**Version 0.2** has most of milestones 1 to 4, and backups and upgrades from 6. What it has is in the [changelog](CHANGELOG.md);
the boxes below are ticked once a whole line is done.

## 0. Design
- [x] Scope, architecture and design documents
- [ ] Prove the Android SMS gateway can use the shop as its server without Google push

## 1. Foundation
- [ ] App skeleton, database migrations, configuration, container image
- [ ] CI: types, lint, tests, performance budgets
- [ ] Operation layer: validation, permissions, audit log, versions and undo
- [ ] Staff login and roles
- [ ] Languages, RTL/LTR, localized URLs
- [ ] Theme tokens, palette generator, light and dark
- [ ] Driver registry with generated settings forms

**Done when** an empty shop runs in Persian and English, light and dark, within the budgets.

## 2. Catalog and storefront
- [ ] Products, variants, attributes, brands, media, stock
- [ ] Categories, manual and rule-based collections, filters, search
- [ ] Section library and homepage composition; Minimal and Bazaar themes
- [ ] Structured data, sitemaps, redirects, canonical rules
- [ ] CSV import/export, demo data

**Done when** a visitor can browse a realistic catalog and an admin can manage it.

## 3. MCP
- [ ] Server, scoped access and connection guide
- [ ] Catalog, content and theme tools
- [ ] Drafts, previews, approval and activity feed
- [ ] Guided shop setup

**Done when** an agent can turn an empty install into a presentable shop without touching the panel,
except for approvals and secrets.

## 4. Selling
- [ ] Basket, guest and account checkout, addresses
- [ ] Shipping zones and rates, tax, order limits
- [ ] Discount codes, sale prices, scheduled promotions
- [ ] Payment drivers: Zarinpal, manual transfer, cash on delivery, test
- [ ] Orders: timeline, partial shipment, cancellation, refunds, invoices, manual orders

**Done when** concurrent checkout, repeated callbacks and abandoned payments are covered by tests and
never oversell or double-charge.

## 5. Messages and customers
- [x] Alerts to staff in Telegram: orders, transfers, money that needs attention, low stock
- [ ] Messaging drivers: Bale, Android phone, one commercial SMS provider, email, log
- [ ] Order and shipment updates, phone login codes, guest tracking
- [ ] Verified reviews, back-in-stock alerts

**Done when** a customer is told about each order step, and a lost phone connection is visible to staff.

## 6. Release 1.0
- [ ] Bold and Classic themes, blog, first-run wizard
- [ ] SEO audit, landing pages, campaign links, share cards, Torob and Google feeds
- [ ] Reports, low-stock alerts, webhooks, backup and restore
- [ ] Accessibility and security review, deployment and upgrade guides

**Done when** a real shop runs on it and has been upgraded and restored from backup.

## After 1.0
Abandoned baskets, returns portal, wishlist, gift cards, customer groups, installment payments, more
feeds and messaging drivers, Search Console connection, bulk campaigns.
