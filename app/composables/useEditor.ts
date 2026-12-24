import { changePatch, copy, isEqual, merge } from '../forms/values'
import type { Merged } from '../forms/values'
import { isUndecided } from '../utils/attempts'
import type { Problem } from '../utils/failure'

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
  /** For something new, which may be saved just as it came. What is typed meanwhile is saved with `save` right after. */
  create?(doc: Doc): Promise<Version<Doc>>
  /** Turns what the form holds into what is stored, such as an emptied text into none. */
  clean?(doc: Doc): Doc
  /** Problems found before sending, by path. Empty when it can be sent. */
  check?(doc: Doc): Record<string, Problem>
  /** Joins what I changed with what is stored now. Needed where a list has items that belong to somebody. */
  merge?(original: Doc, mine: Doc, theirs: Doc): Merged<Doc>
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

  const isNew = ref(options.create !== undefined)
  /** Was sent, but no answer came: it may be saved by now. */
  let lost: { send(): Promise<Version<Doc>>, sent: Doc } | null = null

  const dirty = computed(() => !isEqual(form.value, original.value))
  useUnsaved(() => dirty.value)

  function reset(version: Version<Doc>) {
    original.value = copy(version.doc)
    form.value = copy(version.doc)
    revision.value = version.revision
    problems.value = {}
    clash.value = null
  }

  /** Goes on from what is stored now, with everything typed since `sent` on top of it. */
  function rebaseOn(version: Version<Doc>, sent: Doc): string[] {
    const { doc, clash } = (options.merge ?? merge<Doc>)(copy(sent), copy(form.value), copy(version.doc))
    original.value = copy(version.doc)
    form.value = doc
    revision.value = version.revision
    return clash
  }

  /** After something else than the form's own saving changed what is stored. */
  function accept(version: Version<Doc>) {
    rebaseOn(version, original.value)
    problems.value = {}
  }

  function settle(version: Version<Doc>, sent: Doc) {
    // Saving takes a moment on a phone, and people go on typing.
    rebaseOn(version, sent)
    problems.value = {}
    clash.value = null
  }

  async function send(attempt: NonNullable<typeof lost>) {
    try {
      settle(await attempt.send(), attempt.sent)
      isNew.value = false
      lost = null
    }
    catch (error) {
      // Signing in again, for example, says nothing about what was sent before.
      if (isUnanswered(error) || (lost === attempt && isUndecided(error))) lost = attempt
      else lost = null
      throw error
    }
  }

  /** First once more what may have arrived, just as it was: the server knows it again. What was typed since is saved after it. */
  async function sendLost(attempt: NonNullable<typeof lost>) {
    try {
      await send(attempt)
    }
    catch (error) {
      // Refused, so it never was saved, and only what the form holds now counts.
      if (lost) throw error
    }
  }

  /** What the form holds, ready to be sent as often as needed. Null when nothing was changed. */
  function attemptNow(): typeof lost {
    const doc = options.clean?.(copy(form.value)) ?? copy(form.value)
    const sent = copy(form.value)
    if (isNew.value) return { sent, send: () => options.create!(doc) }
    const before = original.value
    const known = revision.value
    const patch = changePatch(before, doc)
    return patch ? { sent, send: () => options.save(patch, known, doc, before) } : null
  }

  const submit = () => act(async () => {
    problems.value = options.check?.(form.value) ?? {}
    if (Object.keys(problems.value).length) {
      await showFirstProblem()
      throw new FieldsNeedCare()
    }
    try {
      if (lost) {
        await sendLost(lost)
        if (!dirty.value) return
      }
      const attempt = attemptNow()
      if (!attempt) return reset({ doc: original.value, revision: revision.value })
      const wasNew = isNew.value
      await send(attempt)
      // What was typed while it was being made.
      const rest = wasNew && dirty.value ? attemptNow() : null
      if (rest) await send(rest)
    }
    catch (error) {
      if (apiFailure(error).details?.reason === 'stale_revision') {
        clash.value = rebaseOn(await options.load(), original.value)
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

  /** Goes back to what is stored. After a lost answer only the server knows what that is. */
  function discard() {
    const wasLost = lost !== null
    lost = null
    reset({ doc: original.value, revision: revision.value })
    if (wasLost && !isNew.value) void act(async () => reset(await options.load()))
  }

  return {
    form, original, revision, isNew, dirty, busy, problem, problems, clash, submit, reset, accept,
    discard,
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
