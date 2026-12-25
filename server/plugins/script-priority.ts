import { defineNitroPlugin } from 'nitropack/runtime'
import { isPanelAddress } from '../security/path'

/**
 * Pages work before their scripts run, so fonts and the first photo go ahead of them. Without this, browsers fetch
 * modules at a high priority, and on a slow connection the largest photo waits for all of them.
 */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('render:html', (html, { event }) => {
    if (isPanelAddress(event.path)) return
    const later = (part: string) => part.replace(/<(?=link rel="modulepreload"|script type="module" src=)(link|script)/g, '<$1 fetchpriority="low"')
    html.head = html.head.map(later)
    html.bodyAppend = html.bodyAppend.map(later)
  })
})
