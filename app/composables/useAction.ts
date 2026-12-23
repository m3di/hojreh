import type { MessageKey } from '~/utils/messages'

/** Runs one thing at a time for a form or button, and keeps the message of its failure. */
export function useAction() {
  const busy = ref(false)
  const problem = ref<MessageKey | null>(null)
  /** Returns false when it failed. */
  async function act(work: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    problem.value = null
    try {
      await work()
      return true
    }
    catch (error) {
      problem.value = failureMessage(error)
      return false
    }
    finally {
      busy.value = false
    }
  }
  return { busy, problem, act }
}
