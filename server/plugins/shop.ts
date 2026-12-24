import { createError } from 'h3'
import type { H3Event } from 'h3'
import { DEFAULT_THEME_STYLE, themeCss } from '../../shared/theme/css'
import type { ThemeStyle } from '../../shared/theme/schema'
import { VISITOR } from '../operations/actor'
import type { OperationOutput } from '../operations'
import { getShop } from '../operations/storefront'
import { endPreview, linkedPreview, openPreview, previewShop } from '../preview'
import { getConfig, runOperation } from '../runtime'
import { isPanelAddress } from '../security/path'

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
    const path = event.path.split('?')[0]!
    const isPanel = isPanelAddress(path)
    const link = isPanel ? null : linkedPreview(event)
    if (link) {
      if (link.token === 'off') endPreview(event)
      else if (!await openPreview(event, link.token)) throw createError({ statusCode: 410, statusMessage: 'Preview expired' })
      // One leading slash only: browsers read `//name` and `/\\name` as an address on another site.
      context.response = { statusCode: 302, headers: { location: link.address.replace(/^[/\\]+/, '/') }, body: '' }
      return
    }
    const preview = isPanel ? null : await previewShop(event)
    const data = preview ?? await runOperation(getShop, {}, VISITOR)
    if (path === '/') {
      context.response = { statusCode: 302, headers: { location: `/${data.settings.languages.default}` }, body: '' }
      return
    }
    // The panel keeps the default look, so no theme can make it unusable.
    const shopCss = () => data.preview ? themeCss(data.style) : cssFor(data.themeVersion, data.style)
    const css = isPanel ? panelCss ??= themeCss(DEFAULT_THEME_STYLE) : shopCss()
    event.context.shop = { data, css, origin: getConfig().url }
  })
})
