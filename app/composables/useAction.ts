import type { Problem } from '~/utils/failure'

/** Runs one thing at a time for a form or button, and keeps the text of its failure. */
export function useAction() {
  const busy = ref(false)
  const problem = ref<Problem | null>(null)
  /** Returns false when it failed, or when something is still running: a second tap does nothing. */
  async function act(work: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    problem.value = null
    try {
      await work()
      return true
    }
    catch (error) {
      problem.value = describeFailure(error)
      return false
    }
    finally {
      busy.value = false
    }
  }
  return { busy, problem, act }
}
