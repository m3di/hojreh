import { expect, it } from 'vitest'
import { listChanges, looksLast, visiblePart } from '../../shared/changes'

it('lists the smallest parts that differ', () => {
  expect(listChanges({ a: 1, b: { c: 'x', d: [1] } }, { a: 1, b: { c: 'y', d: [1, 2] } })).toEqual([
    { path: 'b.c', before: 'x', after: 'y' }, { path: 'b.d', before: [1], after: [1, 2] },
  ])
  expect(listChanges(null, { a: 1 })).toEqual([{ path: '', before: null, after: { a: 1 } }])
  expect(listChanges({ a: 1 }, { a: 1 })).toEqual([])
})

it('follows things with an id through a move', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id, size: 1 }))
  expect(listChanges([a, b], [b, a])).toEqual([{ path: 'order', before: ['a', 'b'], after: ['b', 'a'] }])
  expect(listChanges([a, b], [{ ...a, size: 2 }, b, c])).toEqual([
    { path: 'a.size', before: 1, after: 2 }, { path: 'c', before: null, after: c },
  ])
})

it('compares variants by reference, and shows where something new stands', () => {
  const at = (ref: string, price: number) => ({ ref, price })
  expect(listChanges({ variants: [at('V-1', 5), at('V-2', 5)] }, { variants: [at('V-1', 5), at('V-2', 6)] }))
    .toEqual([{ path: 'variants.V-2.price', before: 5, after: 6 }])
  const [a, b] = [{ id: 'a' }, { id: 'b' }]
  expect(listChanges([a], [b, a])).toContainEqual({ path: 'order', before: ['a'], after: ['b', 'a'] })
})

it('never lets one of two things with the same name disappear', () => {
  const before = [{ id: 'a', size: 1 }]
  const after = [{ id: 'a', size: 9 }, { id: 'a', size: 1 }]
  expect(listChanges(before, after)).toEqual([{ path: '', before, after }])
})

it('says how much a closed list leaves out, and leaves out nothing when open', () => {
  const rows = Array.from({ length: 70 }, (_, index) => ({ values: [{ text: 'old' }, { text: 'x'.repeat(index === 3 ? 601 : 600) }] }))
  expect(visiblePart(rows, false)).toMatchObject({ rows: rows.slice(0, 60), moreRows: 10, longValues: 1 })
  expect(visiblePart(rows, true)).toEqual({ rows, moreRows: 0, longValues: 0 })
})

it('puts changed content before changed looks', () => {
  const paths = ['theme.style.mode', 'theme.variants.header.height', 'theme.composition.home', 'variants.V-1.price', 'note']
  expect(looksLast(paths.map(path => ({ path }))).map(({ path }) => path))
    .toEqual(['theme.composition.home', 'variants.V-1.price', 'note', 'theme.variants.header.height', 'theme.style.mode'])
})
