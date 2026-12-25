import { z } from 'zod'
import { getLogin } from '../../auth/services'
import { deleteSession } from '../../auth/sessions'
import { defineApi, readJson, sessionToken, setSessionCookie, visitorAddress } from '../../http'
import { OperationError } from '../../operations/errors'
import { getDb } from '../../runtime'

const input = z.object({ email: z.string().max(200), password: z.string().max(200) })

export default defineApi(async (event) => {
  const parsed = input.safeParse(await readJson(event))
  if (!parsed.success) throw new OperationError('invalid_input', 'Send an email and a password')
  const token = await getLogin()({ ...parsed.data, address: visitorAddress(event) })
  const previous = sessionToken(event)
  if (previous) await deleteSession(getDb(), previous)
  setSessionCookie(event, token)
  return { ok: true }
})
