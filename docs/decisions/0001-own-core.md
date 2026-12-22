# 0001: Build our own core on Nuxt and PostgreSQL

**Status:** accepted, 2026-12-22

## Context

We want a small shop that one person can deploy and run through an agent, in RTL and LTR languages.
We considered WooCommerce, Medusa and Vendure.

## Decision

Build a small core of our own as a single Nuxt application with PostgreSQL. Use libraries for generic
parts such as authentication, jobs and translation.

## Reasons

- The panel and MCP must share one operation layer with drafts, undo and audit. Adding that to an existing
  platform means working around its own write paths.
- Theming, languages and performance budgets affect every page, so they need to be there from the start.
- One application and one database are easy for a small shop to host.

## Costs

- We own the correctness of money, stock, tax and discounts. These need thorough tests, including concurrency.
- There is no existing plugin ecosystem. Drivers and sections have to be easy to add.
- Someone who only needs a shop quickly is better served by WooCommerce today.
