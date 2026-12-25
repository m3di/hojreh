import type { MessageKey } from '~/utils/messages'
import { alertsLinks } from './alerts'
import { catalogLinks } from './catalog'
import { coreLinks, settingsLinks } from './core'
import { mcpLinks } from './mcp'
import { mediaLinks } from './media'
import { discountsLinks, ordersLinks } from './orders'
import { paymentsLinks } from './payments'
import { themeLinks } from './theme'
import type { PanelLink } from './types'

/** The panel's menu, in this order. Each area lists its own pages. */
export const panelGroups: { id: string, label?: MessageKey, links: PanelLink[] }[] = [
  { id: 'home', links: coreLinks },
  { id: 'shop', label: 'panel.nav.shop', links: [...ordersLinks, ...catalogLinks, ...discountsLinks, ...mediaLinks] },
  { id: 'look', label: 'panel.nav.look', links: themeLinks },
  { id: 'agents', label: 'panel.nav.agents', links: mcpLinks },
  { id: 'manage', label: 'panel.nav.manage', links: [...paymentsLinks, ...alertsLinks, ...settingsLinks] },
]
