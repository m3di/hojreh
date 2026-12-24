import type { Problem } from '~/utils/failure'
import type { MessageKey } from '~/utils/messages'

export interface Toast extends Problem {
  id: number
  tone: 'good' | 'bad'
  undo?: () => Promise<unknown>
}

/** Only ever filled in the browser, so requests on the server share nothing but an empty list. */
const toasts = shallowRef<Toast[]>([])
let lastId = 0

/** Short news at the edge of the screen. One that can be undone stays long enough to be read and used. */
export function useToast() {
  const dismiss = (id: number) => void (toasts.value = toasts.value.filter(toast => toast.id !== id))

  function show(toast: Omit<Toast, 'id'>) {
    if (import.meta.server) return
    const id = ++lastId
    // Good news replaces older good news, so work done quickly never hides the page. Failures stay to be read.
    toasts.value = [...toasts.value.filter(other => other.tone === 'bad').slice(-2), { ...toast, id }]
    setTimeout(dismiss, toast.undo ? 12_000 : 5000, id)
  }

  return {
    toasts,
    dismiss,
    done: (key: MessageKey, values?: Problem['values'], undo?: Toast['undo']) => show({ key, values, undo, tone: 'good' }),
    failed: (error: unknown) => show({ ...describeFailure(error), tone: 'bad' }),
  }
}
