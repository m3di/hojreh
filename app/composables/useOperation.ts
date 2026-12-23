import type { OperationInput, OperationName, OperationOutput } from '~~/server/operations'
import type { MessageKey } from '~/utils/messages'

/** What JSON does to an operation's result: dates arrive as text. */
export type Serialized<T> = T extends Date ? string
  : T extends (infer Item)[] ? Serialized<Item>[]
    : T extends object ? { [Key in keyof T]: Serialized<T[Key]> } : T

export interface ApiFailure {
  code: string
  message: string
  details?: Record<string, unknown>
}

/** The error a server endpoint sent, or `internal` when there was no proper answer. */
export function apiFailure(error: unknown): ApiFailure {
  const body = (error as { data?: { error?: ApiFailure } } | null | undefined)?.data?.error
  return body?.code ? body : { code: 'internal', message: String(error) }
}

export const failureMessage = (error: unknown) => `errors.${apiFailure(error).code}` as MessageKey

/** Runs an operation as the signed-in staff member. Also works while rendering on the server. */
export function useOperation() {
  const request = useRequestFetch()
  // Opening a page sends no Origin, but operations refuse requests without one. While rendering, the
  // server itself is asking, so it says so. Only read during rendering: a link can open any page.
  const origin = import.meta.server ? useRequestEvent()?.context.shop?.origin : undefined
  return async <Name extends OperationName>(name: Name, input: OperationInput<Name>) => {
    const { result } = await request<{ result: Serialized<OperationOutput<Name>> }>(`/api/panel/operations/${name}`, {
      method: 'POST', body: input as Record<string, unknown>, headers: origin ? { origin } : undefined,
    })
    return result
  }
}
