import type { GroupField } from '~/forms/fields'
import { faultProblems, findFaults, toInput } from '~/forms/values'
import type { Problem } from '../utils/failure'
import type { DraftTheme } from './useDraft'

/** The form over one part of the draft: its style, or its variants. */
export function useThemePart<Part extends 'style' | 'variants'>(part: Part, start: { theme: DraftTheme, revision: number }, form: GroupField) {
  type Doc = Record<string, unknown>
  const operation = useOperation()
  const { changed, putBack } = useDraft()
  const { done } = useToast()
  const partOf = ({ theme, revision }: typeof start) => ({ doc: theme[part] as Doc, revision })
  let latest = start

  const editor = useEditor<Doc>({
    start: partOf(start),
    async load() {
      latest = await operation('theme.get-draft', {})
      return partOf(latest)
    },
    clean: doc => toInput(form, doc) as Doc,
    check: doc => faultProblems(findFaults(form, toInput(form, doc)), part),
    // The one rule between two options. Its text says what to do about it.
    explain: (error): Record<string, Problem> => fieldProblems(error)['variants.header'] ? { 'variants.header': { key: 'panel.theme.header.menuNeeded' } } : {},
    async save(patch, expectedRevision) {
      const before = latest
      latest = await operation('theme.update-draft', { patch: { [part]: patch }, expectedRevision })
      const after = latest
      await changed()
      done('panel.theme.saved', {}, async () => {
        await putBack(before.theme, after)
        // What was typed since then stays, and is put on top of the older draft when it is saved.
        if (editor.dirty.value) return
        latest = await operation('theme.get-draft', {})
        editor.reset(partOf(latest))
      })
      return partOf(latest)
    },
  })
  return editor
}
