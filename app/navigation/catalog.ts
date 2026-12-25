import type { PanelLink } from './types'

export const catalogLinks: PanelLink[] = [
  { to: '/panel/products', label: 'panel.products.title', permission: 'catalog.read', icon: 'products' },
  { to: '/panel/categories', label: 'panel.categories.title', permission: 'catalog.read', icon: 'categories' },
  { to: '/panel/stock', label: 'panel.stock.title', permission: 'catalog.read', icon: 'stock' },
]
