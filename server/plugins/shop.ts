import type { H3Event } from 'h3'
import { DEFAULT_THEME_STYLE, themeCss } from '../../shared/theme/css'
import type { ThemeStyle } from '../../shared/theme/schema'
import { VISITOR } from '../operations/actor'
import type { OperationOutput } from '../operations'
import { getShop } from '../operations/storefront'
import { getConfig, runOperation } from '../runtime'

declare module 'h3' {
  interface H3EventContext {
    /** Set whenever a page is rendered. Only `data` goes to the browser. */
    shop?: { data: OperationOutput<'storefront.get-shop'>, css: string, origin: string }
  }
}

let cached: { version: number, css: string } | undefined
let panelCss: string | undefined

/** Published versions never change, so their CSS is made once. */
function cssFor(version: number, style: ThemeStyle): string {
  if (cached?.version !== version) cached = { version, css: themeCss(style) }
  return cached.css
}

/**
 * Reads the shop right before Vue renders. Whatever the address, a page can then count on having it, so
 * there is no list of addresses to keep.
 */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('render:before', async (context: { event: H3Event, response?: object }) => {
    const { event } = context
    if (event.method !== 'GET' && event.method !== 'HEAD') {
      context.response = { statusCode: 405, headers: { 'allow': 'GET, HEAD', 'content-type': 'text/plain' }, body: 'Method not allowed' }
      return
    }
    const data = await runOperation(getShop, {}, VISITOR)
    const path = event.path.split('?')[0]!
    if (path === '/') {
      context.response = { statusCode: 302, headers: { location: `/${data.settings.languages.default}` }, body: '' }
      return
    }
    // The panel keeps the default look, so no theme can make it unusable.
    const css = /^\/panel(?:\/|$)/.test(path) ? panelCss ??= themeCss(DEFAULT_THEME_STYLE) : cssFor(data.themeVersion, data.style)
    event.context.shop = { data, css, origin: getConfig().url }
  })
})
