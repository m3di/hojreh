import { defineEventHandler } from 'h3'

/** The process is up. Says nothing about the database: see `/api/ready`. */
export default defineEventHandler(() => ({ status: 'ok' }))
