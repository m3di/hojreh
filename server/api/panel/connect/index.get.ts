import { getQuery } from 'h3'
import { defineApi, requireStaff } from '../../../http'
import { getOAuth } from '../../../mcp/services'

/** What an app asks for, for the page where a person agrees or refuses. */
export default defineApi(async (event) => {
  const staff = await requireStaff(event)
  return getOAuth().describe(getQuery(event), staff)
})
