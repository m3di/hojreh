import type { PanelLink } from './types'

export const paymentsLinks: PanelLink[] = [
  { to: '/panel/selling', label: 'panel.selling.title', permission: 'settings.read', icon: 'delivery' },
  { to: '/panel/payment-methods', label: 'panel.payments.title', permission: 'drivers.manage', icon: 'payment' },
]
