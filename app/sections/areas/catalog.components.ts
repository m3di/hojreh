import type { SectionComponents } from '../components'
import type { catalogSections } from './catalog'

export const catalogComponents: SectionComponents<typeof catalogSections> = {
  'category-tiles': defineAsyncComponent(() => import('../category-tiles/CategoryTiles.vue')),
  'product-row': defineAsyncComponent(() => import('../product-row/ProductRow.vue')),
  'product-spotlight': defineAsyncComponent(() => import('../product-spotlight/ProductSpotlight.vue')),
}
