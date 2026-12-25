import { createError, defineEventHandler } from 'h3'
import { whenStarted } from '../startup'

const ALWAYS = new Set(['/api/health', '/api/ready'])

export default defineEventHandler(async (event) => {
  if (ALWAYS.has(event.path)) return
  if (!await whenStarted()) throw createError({ statusCode: 503, statusMessage: 'The server could not start' })
})
