import { defineEventHandler, toWebRequest } from 'h3'
import { getMcpEndpoint } from '../mcp/services'

export default defineEventHandler(event => getMcpEndpoint(useRuntimeConfig().public.version)(toWebRequest(event)))
