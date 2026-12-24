import { Readable } from 'node:stream'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAttempts, savedBefore } from '../../app/utils/attempts'
import { saveCounts } from '../../app/forms/count'
import { createProduct, getProduct, listProducts } from '../../server/operations/catalog/products'
import { adjustStock, countStock } from '../../server/operations/catalog/stock'
import type { AnyOperation } from '../../server/operations/define'
import { OperationError } from '../../server/operations/errors'
import { requestKey } from '../../server/operations/request-id'
import type { RunOperation } from '../../server/operations/runner'
import { EDITOR, testDatabase } from '../support/database'

let pool: pg.Pool
let run: RunOperation
beforeAll(async () => { ({ pool, run } = await testDatabase()) })
afterAll(() => pool.end())

const MINUTE = 60_000
type Saved = { variants: { variant: string, stock: number }[] }

/** A form of the panel with the real server behind it. `lost`: saved, but the answer does not arrive. `signedOut`: 401. */
function openForm() {
  let time = 0
  const attempts = createAttempts(() => time)
  return {
    wait: (ms: number) => void (time += ms),
    close: attempts.forget,
    async send(operation: AnyOperation, input: unknown, way: 'fine' | 'lost' | 'signedOut' = 'fine') {
      const id = attempts.idFor(operation.name)
      try {
        if (way === 'signedOut') throw new OperationError('unauthenticated', 'Sign in first')
        const result: unknown = await run(operation, input, EDITOR, { requestId: id })
        if (way === 'lost') throw Object.assign(new Error('fetch failed'), { name: 'FetchError' })
        attempts.done(operation.name)
        return result
      }
      catch (error) {
        // As it arrives in the browser.
        const failure = error instanceof OperationError ? Object.assign(new Error(error.message), { data: { error: JSON.parse(JSON.stringify(error)) } }) : error
        attempts.failed(operation.name, id, failure)
        throw failure
      }
    },
  }
}
async function bag(stock: number) {
  const { ref, variants: [variant] } = await run(createProduct, { title: { en: 'Bag' }, variants: [{ price: 1000, stock }] }, EDITOR)
  return { variant: variant!.ref, stock: async () => (await run(getProduct, { product: ref }, EDITOR)).variants[0]!.stock }
}
const plus = (variant: string, change: number) => ({ items: [{ variant, change }], reason: 'received' })

describe('trying again after a lost answer', () => {
  it('adds stock once, also when the session ended in between', async () => {
    const { variant, stock } = await bag(37)
    const form = openForm()
    await expect(form.send(adjustStock, plus(variant, 5), 'lost')).rejects.toThrow()
    await expect(form.send(adjustStock, plus(variant, 5), 'signedOut')).rejects.toThrow()
    expect((await form.send(adjustStock, plus(variant, 5)) as Saved).variants[0]!.stock).toBe(42)
    expect(await stock()).toBe(42)
  })

  it('makes one product, also hours later', async () => {
    const form = openForm()
    const input = { title: { en: 'Slow network' }, variants: [{ price: 1 }] }
    await expect(form.send(createProduct, input, 'lost')).rejects.toThrow()
    form.wait(11 * MINUTE)
    await expect(form.send(createProduct, input, 'lost')).rejects.toThrow()
    form.wait(20 * 60 * MINUTE)
    await form.send(createProduct, input)
    expect((await run(listProducts, { query: 'Slow network' }, EDITOR)).total).toBe(1)
  })

  it('does the same again when the form was closed, or after it worked', async () => {
    const { variant, stock } = await bag(30)
    const form = openForm()
    await expect(form.send(adjustStock, plus(variant, 7), 'lost')).rejects.toThrow()
    form.close()
    await form.send(adjustStock, plus(variant, 7))
    expect(await stock()).toBe(44)
    await form.send(adjustStock, plus(variant, 7))
    expect(await stock()).toBe(51)
  })

  it('tells what was saved when something else is sent, and does that only when asked again', async () => {
    const { variant, stock } = await bag(10)
    const form = openForm()
    await expect(form.send(adjustStock, plus(variant, 5), 'lost')).rejects.toThrow()
    const error = await form.send(adjustStock, plus(variant, 8)).catch(caught => caught)
    expect(savedBefore<Saved>(error)?.variants).toMatchObject([{ variant, stock: 15 }])
    expect(await stock()).toBe(15)
    await form.send(adjustStock, plus(variant, 8))
    expect(await stock()).toBe(23)
  })

  it('goes on after a refusal, which shows that nothing was saved', async () => {
    const { variant, stock } = await bag(1)
    const form = openForm()
    await expect(form.send(adjustStock, { ...plus(variant, -5), reason: 'lost' })).rejects.toThrow()
    await form.send(adjustStock, plus(variant, 2))
    expect(await stock()).toBe(3)
  })

  it('corrects a counted number after the first one was saved', async () => {
    const [one, two] = [await bag(10), await bag(20)]
    const form = openForm()
    const typed = [{ variant: one.variant, name: '', expected: 10, value: 8 }, { variant: two.variant, name: '', expected: 20, value: 19 }]
    const send = (way: 'fine' | 'lost') => (items: unknown) => form.send(countStock, { items }, way) as Promise<Saved>
    await expect(saveCounts(typed, send('lost'), () => {})).rejects.toThrow()
    await saveCounts([{ ...typed[0]!, value: 9 }, typed[1]!], send('fine'), () => {})
    expect([await one.stock(), await two.stock()]).toEqual([9, 19])
  })
})

it('takes an upload as the same one by its details, without reading it', () => {
  const key = (name: string) => requestKey('a'.repeat(32), EDITOR, 'media.upload', { file: Readable.from(['x']), name }).input
  expect(key('bag')).toBe(key('bag'))
  expect(key('bag')).not.toBe(key('other'))
})
