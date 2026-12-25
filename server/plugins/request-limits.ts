import { limitRequest } from '../request-limits'

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('request', event => limitRequest(event.node.req))
})
