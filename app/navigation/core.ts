import type { PanelLink } from './types'

export const coreLinks: PanelLink[] = [
  { to: '/panel', label: 'panel.nav.home', permission: 'settings.read', icon: 'home' },
]

export const settingsLinks: PanelLink[] = [
  { to: '/panel/settings', label: 'panel.settings.title', permission: 'settings.read', icon: 'settings' },
  { to: '/panel/staff', label: 'panel.staff.title', permission: 'staff.manage', icon: 'staff' },
  { to: '/panel/drivers', label: 'panel.drivers.title', permission: 'drivers.manage', icon: 'drivers' },
]
