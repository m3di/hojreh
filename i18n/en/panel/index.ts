import core from './core.json'
import theme from './theme.json'
import catalog from './catalog.json'
import media from './media.json'
import mcp from './mcp.json'
import orders from './orders.json'
import payments from './payments.json'
import alerts from './alerts.json'

export default { ...core, ...theme, ...catalog, ...media, ...mcp, ...orders, ...payments, ...alerts }
