import type { ApiFailure } from '~/composables/useOperation'
import type { MessageKey } from './messages'
import { hasMessage } from './messages'

/** A text with what belongs in it: how the panel says what went wrong. */
export interface Problem { key: MessageKey, values?: Record<string, string | number> }

const MB = 1024 * 1024

/** Values for the placeholders of a reason's text. Anything that is not a plain value is left out. */
function valuesOf(details: Record<string, unknown>): Record<string, string | number> {
  const values: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(details)) {
    if (typeof value === 'string' || typeof value === 'number') values[name] = value
    else if (Array.isArray(value)) values[name] = value.filter(item => typeof item === 'string').join('، ')
  }
  if (typeof details.maxBytes === 'number') values.megabytes = Math.round(details.maxBytes / MB)
  return values
}

/** The error a server endpoint sent. `offline` when nothing came back, `internal` when it was no proper answer. */
export function apiFailure(error: unknown): ApiFailure {
  const { data, statusCode, response } = (error ?? {}) as { data?: { error?: ApiFailure }, statusCode?: number, response?: unknown }
  if (data?.error?.code) return data.error
  const noAnswer = error instanceof Error && error.name === 'FetchError' && !response && !statusCode
  return { code: noAnswer ? 'offline' : 'internal', message: String(error) }
}

/** Nobody knows whether it was done: the answer was lost, or the server failed at a moment when it may have been saved. */
export const isUnanswered = (error: unknown) => ['offline', 'internal'].includes(apiFailure(error).code)

/** The most exact text there is for a failure: that of its reason, or of its code. */
export function describeFailure(error: unknown): Problem {
  const { code, details = {} } = apiFailure(error)
  const key = `errors.reason.${String(details.reason)}`
  if (details.reason && hasMessage(key)) return { key, values: valuesOf(details) }
  return { key: `errors.${code}` as MessageKey, values: valuesOf(details) }
}

interface Issue { path: string, code: string, reason?: string }

const ISSUES: Record<string, MessageKey> = {
  too_big: 'errors.issue.too_big',
  too_small: 'errors.issue.too_small',
  invalid_format: 'errors.issue.bad_format',
  invalid_type: 'errors.issue.required',
  invalid_value: 'errors.issue.bad_format',
}

/** Problems of single fields, by their path in what was sent. A field shows only its first one. */
export function fieldProblems(error: unknown): Record<string, Problem> {
  const issues = apiFailure(error).details?.issues as Issue[] | undefined
  const problems: Record<string, Problem> = {}
  for (const { path, code, reason } of issues ?? []) {
    const byReason = `errors.reason.${reason}`
    problems[path] ??= { key: reason && hasMessage(byReason) ? byReason : ISSUES[code] ?? 'errors.issue.other' }
  }
  return problems
}
