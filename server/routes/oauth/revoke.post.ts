import { getOAuth } from '../../mcp/services'
import { defineOAuth, readForm } from '../../oauth-http'

export default defineOAuth({ perMinute: 60 }, async (event) => {
  await getOAuth().revoke(await readForm(event))
  return {}
})
