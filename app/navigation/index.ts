import { catalogLinks } from './catalog'
import { coreLinks } from './core'
import { mcpLinks } from './mcp'
import { mediaLinks } from './media'
import { ordersLinks } from './orders'
import { paymentsLinks } from './payments'
import { themeLinks } from './theme'

/** The panel's menu, in this order. Each area lists its own pages. */
export const panelLinks = [...coreLinks, ...ordersLinks, ...catalogLinks, ...mediaLinks, ...themeLinks, ...paymentsLinks, ...mcpLinks]
