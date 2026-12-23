import { defineEventHandler, setResponseHeader } from 'h3'
import { getOAuth } from '../../../mcp/services'

export default defineEventHandler((event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  return getOAuth().resourceMetadata()
})
