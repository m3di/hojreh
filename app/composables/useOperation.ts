import type { OperationInput, OperationName, OperationOutput } from '~~/server/operations'

/** What JSON does to an operation's result: dates arrive as text. */
export type Serialized<T> = T extends Date ? string
  : T extends (infer Item)[] ? Serialized<Item>[]
    : T extends object ? { [Key in keyof T]: Serialized<T[Key]> } : T

export interface ApiFailure {
  code: string
  message: string
  details?: Record<string, unknown>
}

/** Set when the session ended while a page was open. The layout then asks for the password over the page, so nothing typed is lost. */
export const useSignedOut = () => useState('signed-out', () => false)

/**
 * Runs operations as the signed-in staff member. Also works while rendering on the server. Each form or dialog has its
 * own: after a lost answer, sending again from the same one is another attempt (see `createAttempts`). One that stays on
 * the page after it was closed calls `forget()`.
 */
export function useOperation() {
  const request = useRequestFetch()
  // Opening a page sends no Origin, but operations refuse requests without one. While rendering, the
  // server itself is asking, so it says so. Only read during rendering: a link can open any page.
  const origin = import.meta.server ? useRequestEvent()?.context.shop?.origin : undefined
  const signedOut = useSignedOut()
  const attempts = createAttempts()
  const run = async <Name extends OperationName>(name: Name, input: OperationInput<Name>) => {
    const id = import.meta.client ? attempts.idFor(name) : undefined
    try {
      const { result } = await request<{ result: Serialized<OperationOutput<Name>> }>(`/api/panel/operations/${name}`, {
        method: 'POST', body: input as Record<string, unknown>, headers: { ...origin ? { origin } : {}, ...id ? { 'idempotency-key': id } : {} },
      })
      attempts.done(name)
      return result
    }
    catch (error) {
      if (id) attempts.failed(name, id, error)
      if (import.meta.client && apiFailure(error).code === 'unauthenticated') signedOut.value = true
      throw error
    }
  }
  return Object.assign(run, { forget: attempts.forget })
}
