import { getSetup } from '../auth/services'
import { createSession } from '../auth/sessions'
import { defineApi, readJson, setSessionCookie, visitorAddress } from '../http'
import { getDb } from '../runtime'

/** Body: `{ token, name, email, password }`. Signs the new owner in. */
export default defineApi(async (event) => {
  const { token, ...account } = await readJson(event)
  const owner = await getSetup().complete({ token: String(token ?? ''), account, address: visitorAddress(event) })
  setSessionCookie(event, await createSession(getDb(), owner))
  return { name: owner.name, role: owner.role }
})
