import { isSetupOpen } from '../auth/setup'
import { defineApi } from '../http'
import { getDb } from '../runtime'

export default defineApi(async () => ({ open: await isSetupOpen(getDb()) }))
