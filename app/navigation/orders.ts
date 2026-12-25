import type { PanelLink } from './types'

export const ordersLinks: PanelLink[] = [
  { to: '/panel/orders', label: 'panel.orders.title', permission: 'orders.read', icon: 'orders' },
]

export const discountsLinks: PanelLink[] = [
  { to: '/panel/discounts', label: 'panel.discounts.title', permission: 'discounts.read', icon: 'discounts' },
]
