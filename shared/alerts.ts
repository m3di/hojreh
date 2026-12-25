/** What staff can be told about through a messenger. When several fit one event, the first one that a recipient wants counts. */
export const ALERT_KINDS = ['money', 'transfer', 'order', 'stock'] as const
export type AlertKind = typeof ALERT_KINDS[number]

/** What a new recipient gets until somebody changes it. */
export const FIRST_ALERT_KINDS: AlertKind[] = ['money', 'transfer', 'order']

export type AlertTarget = 'person' | 'group'

/** How long a link for connecting works. */
export const ALERT_LINK_MINUTES = 10

/**
 * Why no message gets through. What is wrong with a single chat is kept with that chat:
 * - `no-connection`: the messenger cannot be reached from this server
 * - `bad-address`: the address of the API is not public, or something else answers there
 * - `bad-token`: the messenger does not know the token
 * - `in-use`: another program reads the messages of the same bot
 * - `not-ready`: the stored settings cannot be read, such as after a change of HOJREH_SECRET_KEY
 */
export const ALERT_PROBLEMS = ['no-connection', 'bad-address', 'bad-token', 'in-use', 'not-ready'] as const
export type AlertProblem = typeof ALERT_PROBLEMS[number]
