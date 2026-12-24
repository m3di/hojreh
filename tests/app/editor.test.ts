import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { useAction } from '../../app/composables/useAction'
import { useEditor } from '../../app/composables/useEditor'
import { apiFailure, describeFailure, fieldProblems, isUnanswered } from '../../app/utils/failure'

// What Nuxt imports by itself.
beforeAll(() => {
  const imports = { computed, nextTick, ref, shallowRef, useAction, apiFailure, describeFailure, fieldProblems, isUnanswered, useUnsaved: () => {} }
  Object.entries(imports).forEach(([name, value]) => vi.stubGlobal(name, value))
})
afterAll(() => vi.unstubAllGlobals())

interface Doc { title: string, text: string }
const refusal = (reason: string) => Object.assign(new Error(reason), { data: { error: { code: 'conflict', message: '', details: { reason } } } })
const noAnswer = () => Object.assign(new Error('fetch failed'), { name: 'FetchError' })

describe('a form that saves', () => {
  it('keeps what is typed while the answer is on its way, and saves it next time', async () => {
    const answers: (() => void)[] = []
    const sent: object[] = []
    const editor = useEditor<Doc>({
      start: { doc: { title: 'a', text: 'a' }, revision: 1 },
      load: () => Promise.reject(new Error('not needed')),
      save: (patch, revision, doc) => new Promise((resolve) => {
        sent.push(patch)
        answers.push(() => resolve({ doc, revision: revision + 1 }))
      }),
    })
    editor.form.value.title = 'b'
    const saving = editor.submit()
    editor.form.value.title = 'bc'
    editor.form.value.text = 'typed meanwhile'
    answers[0]!()
    await saving
    expect(editor.form.value).toEqual({ title: 'bc', text: 'typed meanwhile' })
    expect(editor.dirty.value).toBe(true)
    const again = editor.submit()
    answers[1]!()
    await again
    expect(sent).toEqual([{ title: 'b' }, { title: 'bc', text: 'typed meanwhile' }])
    expect(editor.dirty.value).toBe(false)
  })

  it('puts my change on top of a newer version, and keeps what is typed when something else changes it', async () => {
    const editor = useEditor<Doc>({
      start: { doc: { title: 'a', text: 'a' }, revision: 1 },
      load: async () => ({ doc: { title: 'theirs', text: 'theirs' }, revision: 5 }),
      save: () => Promise.reject(refusal('stale_revision')),
    })
    editor.form.value.title = 'mine'
    await editor.submit()
    expect(editor.form.value).toEqual({ title: 'mine', text: 'theirs' })
    expect(editor.clash.value).toEqual(['title'])
    editor.accept({ doc: { title: 'theirs', text: 'archived' }, revision: 6 })
    expect(editor.form.value).toEqual({ title: 'mine', text: 'archived' })
  })

  it('makes a new thing once: an attempt without an answer is repeated as it was, and the rest is saved after it', async () => {
    const calls: [string, Doc][] = []
    let isLost = true
    const editor = useEditor<Doc>({
      start: { doc: { title: '', text: '' }, revision: 0 },
      load: () => Promise.reject(new Error('not needed')),
      async create(doc) {
        calls.push(['create', doc])
        if (isLost) throw noAnswer()
        return { doc, revision: 1 }
      },
      async save(_patch, revision, doc) {
        calls.push(['save', doc])
        return { doc, revision: revision + 1 }
      },
    })
    editor.form.value.title = 'first'
    expect(await editor.submit()).toBe(false)
    expect(editor.isNew.value).toBe(true)
    isLost = false
    editor.form.value.title = 'second'
    expect(await editor.submit()).toBe(true)
    expect(calls.map(([name, { title }]) => `${name} ${title}`)).toEqual(['create first', 'create first', 'save second'])
    expect(editor.isNew.value).toBe(false)
    expect(editor.dirty.value).toBe(false)
  })
  it('still knows the lost attempt after the session ended, and says nothing of somebody else', async () => {
    const answers = [noAnswer, () => Object.assign(new Error('signed out'), { data: { error: { code: 'unauthenticated', message: '' } } })]
    const sent: [object, number][] = []
    const editor = useEditor<Doc>({
      start: { doc: { title: 'a', text: 'a' }, revision: 1 },
      load: () => Promise.reject(new Error('not needed')),
      async save(patch, revision, doc) {
        sent.push([patch, revision])
        const answer = answers.shift()
        if (answer) throw answer()
        return { doc, revision: revision + 1 }
      },
    })
    editor.form.value.title = 'first'
    await editor.submit()
    editor.form.value.title = 'second'
    await editor.submit()
    expect(await editor.submit()).toBe(true)
    expect(sent).toEqual([[{ title: 'first' }, 1], [{ title: 'first' }, 1], [{ title: 'first' }, 1], [{ title: 'second' }, 2]])
    expect([editor.dirty.value, editor.clash.value]).toEqual([false, null])
  })

  it('shows what was saved when the changes are thrown away after a lost answer', async () => {
    const editor = useEditor<Doc>({
      start: { doc: { title: 'a', text: 'a' }, revision: 1 },
      load: async () => ({ doc: { title: 'saved after all', text: 'a' }, revision: 2 }),
      save: () => Promise.reject(noAnswer()),
    })
    editor.form.value.title = 'saved after all'
    await editor.submit()
    editor.discard()
    await vi.waitFor(() => expect(editor.revision.value).toBe(2))
    expect(editor.form.value.title).toBe('saved after all')
    expect(editor.dirty.value).toBe(false)
  })
})
