import { setResponseStatus } from 'h3'
import { readJson } from '../../http'
import { getOAuth } from '../../mcp/services'
import { defineOAuth } from '../../oauth-http'

export default defineOAuth({ perMinute: 10 }, async (event) => {
  const client = await getOAuth().register(await readJson(event))
  setResponseStatus(event, 201)
  return client
})
