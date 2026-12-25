/** Stable codes: clients, agents and message files (`errors.<code>`) depend on them. */
export const ERROR_STATUS = {
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  /** Never possible through MCP. */
  not_available: 403,
  /** Possible, but a person has to approve it in the panel. */
  approval_required: 403,
  not_found: 404,
  conflict: 409,
  setup_closed: 410,
  rate_limited: 429,
  internal: 500,
  /** The server lacks something, such as disk space. Its message says what whoever runs it should do. */
  unavailable: 503,
} as const

export type ErrorCode = keyof typeof ERROR_STATUS

export class OperationError extends Error {
  override name = 'OperationError'

  /** `message` is for developers and agents; `details` must be safe to show to the caller. */
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }

  get status(): number {
    return ERROR_STATUS[this.code]
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details }
  }
}
