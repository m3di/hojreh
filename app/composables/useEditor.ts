import { changePatch, copy, isEqual, overlap, rebase } from '~/forms/values'
import type { Problem } from '~/utils/failure'

interface Version<Doc> { doc: Doc, revision: number }

/**
 * A form over something that has a revision. It knows what the person changed, sends only that, and when somebody else
 * saved in between it puts the person's changes on top of the newer version instead of losing either.
 */
export function useEditor<Doc extends object>(options: {
  start: Version<Doc>
  load(): Promise<Version<Doc>>
  /** Gets the merge patch from what was loaded, the whole document, and what was loaded. Returns what is stored now. */
  save(patch: Record<string, unknown>, revision: number, doc: Doc, before: Doc): Promise<Version<Doc>>
  /** For something new, which may be saved just as it came. */
  always?: boolean
  /** Turns what the form holds into what is stored, such as an emptied text into none. */
  clean?(doc: Doc): Doc
  /** Problems found before sending, by path. Empty when it can be sent. */
  check?(doc: Doc): Record<string, Problem>
  /** Problems of single fields in the server's answer, beside those in its `issues`. */
  explain?(error: unknown, doc: Doc): Record<string, Problem>
}) {
  const { busy, problem, act } = useAction()
  const original = shallowRef<Doc>(copy(options.start.doc))
  const form = ref<Doc>(copy(options.start.doc)) as Ref<Doc>
  const revision = ref(options.start.revision)
  const problems = ref<Record<string, Problem>>({})
  /** Set after a collision: the fields that both people changed. Empty when they changed different ones. */
  const clash = ref<string[] | null>(null)

  const dirty = computed(() => !isEqual(form.value, original.value))
  useUnsaved(() => dirty.value)

  function reset(version: Version<Doc>) {
    original.value = copy(version.doc)
    form.value = copy(version.doc)
    revision.value = version.revision
    problems.value = {}
    clash.value = null
  }

  async function catchUp() {
    const latest = await options.load()
    const mine = changePatch(original.value, copy(form.value))
    clash.value = overlap(mine, changePatch(original.value, latest.doc))
    form.value = rebase(original.value, copy(form.value), copy(latest.doc)) as Doc
    original.value = copy(latest.doc)
    revision.value = latest.revision
  }

  const submit = () => act(async () => {
    problems.value = options.check?.(form.value) ?? {}
    if (Object.keys(problems.value).length) {
      await showFirstProblem()
      throw new FieldsNeedCare()
    }
    const doc = options.clean?.(copy(form.value)) ?? copy(form.value)
    const patch = changePatch(original.value, doc)
    if (!patch && !options.always) return reset({ doc: original.value, revision: revision.value })
    try {
      reset(await options.save(patch ?? {}, revision.value, doc, original.value))
    }
    catch (error) {
      if (apiFailure(error).details?.reason === 'stale_revision') {
        await catchUp()
        return
      }
      problems.value = { ...fieldProblems(error), ...options.explain?.(error, form.value) }
      if (Object.keys(problems.value).length) {
        await showFirstProblem()
        throw new FieldsNeedCare()
      }
      throw error
    }
  })

  return {
    form, original, revision, dirty, busy, problem, problems, clash, submit, reset,
    /** Goes back to what is stored. */
    discard: () => reset({ doc: original.value, revision: revision.value }),
  }
}

/** Says at the save button that something is wrong further up, where the field itself has the exact text. */
export class FieldsNeedCare extends Error {
  data = { error: { code: 'invalid_input', message: '', details: { reason: 'check_fields' } } }
}

/** Brings the first field with a problem into view and puts the cursor there. */
export async function showFirstProblem() {
  await nextTick()
  const field = document.querySelector<HTMLElement>('[aria-invalid="true"]')
  field?.scrollIntoView({ block: 'center' })
  field?.focus({ preventScroll: true })
}
