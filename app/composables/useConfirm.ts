import type { Problem } from '~/utils/failure'
import type { MessageKey } from '~/utils/messages'

export interface Question {
  title: Problem
  /** What will happen, one line each. */
  lines?: Problem[]
  confirm: MessageKey
  cancel?: MessageKey
  danger?: boolean
}

const asked = shallowRef<(Question & { answer: (yes: boolean) => void }) | null>(null)

/** Asks before something that cannot be taken back. `PanelConfirm` in the layout shows it. */
export function useConfirm() {
  function answer(yes: boolean) {
    asked.value?.answer(yes)
    asked.value = null
  }
  const confirm = (question: Question) => new Promise<boolean>((resolve) => {
    answer(false)
    asked.value = { ...question, answer: resolve }
  })
  return { asked, answer, confirm }
}
