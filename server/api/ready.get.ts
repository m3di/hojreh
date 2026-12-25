import { defineEventHandler, setResponseStatus } from 'h3'
import { getPool } from '../runtime'
import { startupStatus } from '../startup'

/** Migrated, and the database answers. */
export default defineEventHandler(async (event) => {
  let status: string = startupStatus()
  if (status === 'ready') {
    const reachable = await getPool().query('select 1').then(() => true, () => false)
    if (!reachable) status = 'database_unreachable'
  }
  if (status !== 'ready') setResponseStatus(event, 503)
  return { status }
})
