import type { PanelLink } from './types'

export const themeLinks: PanelLink[] = [
  { to: '/panel/theme', label: 'panel.theme.title', permission: 'theme.read', icon: 'theme' },
  { to: '/panel/pages', label: 'panel.pages.title', permission: 'theme.read', icon: 'pages' },
]
