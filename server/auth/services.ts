import { getConfig, getDb, runOperation } from '../runtime'
import { createLogin } from './login'
import { createSetup, isSetupOpen } from './setup'

let login: ReturnType<typeof createLogin> | undefined
let setup: ReturnType<typeof createSetup> | undefined

export const getLogin = () => login ??= createLogin(getDb())
export const getSetup = () => setup ??= createSetup(getDb(), runOperation, getConfig().setupToken)

/** Called once at start: tells the person at the server log how to create the owner. */
export async function announceSetup(): Promise<void> {
  if (!await isSetupOpen(getDb())) return
  const { generatedToken } = getSetup()
  const page = `${getConfig().url}/panel/setup`
  console.info(generatedToken
    ? `[setup] This shop has no owner yet. Open ${page} and use this one-time token: ${generatedToken}`
    : `[setup] This shop has no owner yet. Open ${page} and use the token from HOJREH_SETUP_TOKEN.`)
}
