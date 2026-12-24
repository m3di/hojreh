import { setResponseStatus } from 'h3'
import { readJson, visitorAddress } from '../../http'
import { getOAuth } from '../../mcp/services'
import { defineOAuth } from '../../oauth-http'
import { getSecretBox } from '../../runtime'
import { networkOf } from '../../security/address'

export default defineOAuth({ perMinute: 10 }, async (event) => {
  const client = await getOAuth().register(await readJson(event), getSecretBox().sign('oauth-client', networkOf(visitorAddress(event))))
  setResponseStatus(event, 201)
  return client
})
