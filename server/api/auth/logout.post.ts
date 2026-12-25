import { deleteSession } from '../../auth/sessions'
import { clearSessionCookie, defineApi, sessionToken } from '../../http'
import { getDb } from '../../runtime'

export default defineApi(async (event) => {
  const token = sessionToken(event)
  if (token) await deleteSession(getDb(), token)
  clearSessionCookie(event)
  return { ok: true }
})
