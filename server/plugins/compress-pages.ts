import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { appendResponseHeader, getRequestHeader } from 'h3'
import { defineNitroPlugin } from 'nitropack/runtime'
import { isPanelAddress } from '../security/path'

const compress = promisify(gzip)

/**
 * Sends pages of the storefront compressed, so that a shop is fast without a proxy that does it. Pages of the panel are
 * left alone: they mix secrets with text from the address, and compressed sizes can give such secrets away. Error pages are drawn by a request inside the server, which reads them as text.
 */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('render:response', async (response, { event }) => {
    if (typeof response.body !== 'string' || response.body.length < 1024 || isPanelAddress(event.path) || /^\/__nuxt_error(?:[/?]|$)/.test(event.path)) return
    appendResponseHeader(event, 'vary', 'Accept-Encoding')
    if (!/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/i.test(getRequestHeader(event, 'accept-encoding') ?? '')) return
    response.body = await compress(response.body)
    response.headers = { ...response.headers, 'content-encoding': 'gzip' }
  })
})
