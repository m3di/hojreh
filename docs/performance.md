# Performance and motion

The shop should feel instant on a mid-range phone and an ordinary mobile connection. These are targets
until there is code to measure; from milestone 1, CI checks them and a regression blocks the merge.

## Budgets

Lab conditions: mid-range mobile profile, simulated 4G, demo catalog.

| Measure | Target |
|---|---|
| Server response, cached page | under 200 ms |
| Largest Contentful Paint | under 1.5 s |
| Interaction to Next Paint (field) | under 100 ms |
| Cumulative Layout Shift | under 0.02 |
| Storefront JavaScript, compressed | under 120 KB per page |
| Fonts, first view | under 100 KB |

## Loading

- Public pages are server-rendered and compressed. Caching them is planned; until then each request reads the database. Price and stock
  are always checked again in the basket and at checkout.
- Links are prefetched when the visitor shows intent, and not when data saving is on.
- Images are responsive and modern format, with stored dimensions and a small placeholder. The main image
  loads first; those below the fold load late.
- Fonts are self-hosted and subset, with size-matched fallbacks. `scripts/fonts/` makes the files and lists their characters.
- Scripts load with low priority, after fonts and the main image.
- Admin code never ships to the storefront.

## No jumps

- Everything that arrives late has its space reserved: images, video, prices, reviews, banners.
- Skeletons match the final layout and appear only if a wait passes about 150 ms, so fast loads do not flicker.
- When filters change, old results stay visible and dimmed until new ones arrive.
- Nothing is inserted above what the visitor is reading.
- Going back restores the scroll position and the loaded list.

## Interaction

- Basket and quantity changes show immediately and roll back with a clear message if the server refuses.
- Payment and order placement are never shown as done before the server confirms.
- Every tap gets visible feedback within 100 ms.

## Scrolling and motion

- Native scrolling only: no scroll hijacking or smooth-scroll libraries. Scroll listeners are passive.
- Animate only `transform` and `opacity`, for 150 to 250 ms. Motion explains a change; it never delays one.
- Product image to product page uses the View Transitions API where supported, and plain navigation elsewhere.
- `prefers-reduced-motion` is respected everywhere.
