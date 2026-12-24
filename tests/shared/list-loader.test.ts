import { describe, expect, it } from 'vitest'
import { listLoader } from '../../app/utils/list-loader'

type Query = Record<string, unknown>
interface Page { list: { products: string[], next: string | null } }

/** A server whose answers arrive when the test says so. */
function setup() {
  const waiting: { query: Query, answer: (page?: Page) => Promise<void> }[] = []
  const loader = listLoader<Page>(query => new Promise((resolve, reject) => {
    waiting.push({ query, answer: async (page) => {
      if (page) resolve(page)
      else reject(new Error('offline'))
      await new Promise(done => setTimeout(done))
    } })
  }))
  loader.page.value = { list: { products: ['a1', 'a2'], next: 'a-next' } }
  return { ...loader, waiting }
}
const list = (next: string | null, ...products: string[]): Page => ({ list: { products, next } })

describe('a list whose filters change', () => {
  it('ignores "show more" while a change is on its way, so lists never mix', async () => {
    const { page, busy, waiting, replace, append } = setup()
    void replace({ color: 'red' })
    await append({ color: 'red' })
    expect(waiting).toHaveLength(1)
    await waiting[0]!.answer(list('b-next', 'b1'))
    expect([page.value.list.products, busy.value]).toEqual([['b1'], false])
    void append({ color: 'red' })
    expect(waiting[1]!.query).toEqual({ color: 'red', cursor: 'b-next' })
    await waiting[1]!.answer(list(null, 'b2'))
    expect(page.value.list.products).toEqual(['b1', 'b2'])
  })

  it('drops products that arrive for an earlier choice', async () => {
    const { page, loadingMore, waiting, replace, append } = setup()
    void append({})
    void replace({ color: 'red' })
    expect(loadingMore.value).toBe(false)
    await waiting[1]!.answer(list(null, 'b1'))
    await waiting[0]!.answer(list(null, 'a3'))
    expect(page.value.list.products).toEqual(['b1'])
  })

  it('knows after a failure that the products are not those of the address, and asks again', async () => {
    const { page, failed, stale, waiting, replace, append } = setup()
    void replace({ color: 'red' })
    await waiting[0]!.answer()
    expect([failed.value, stale.value]).toEqual([true, true])
    void append({ color: 'red' })
    expect(waiting[1]!.query).toEqual({ color: 'red' })
    await waiting[1]!.answer(list(null, 'b1'))
    expect([page.value.list.products, failed.value, stale.value]).toEqual([['b1'], false, false])
  })

  it('still fits its address when only "show more" failed', async () => {
    const { page, failed, stale, waiting, append } = setup()
    void append({})
    await waiting[0]!.answer()
    expect([failed.value, stale.value, page.value.list.products]).toEqual([true, false, ['a1', 'a2']])
  })
})
