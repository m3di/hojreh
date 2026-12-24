import { describe, expect, it } from 'vitest'
import { saveCounts } from '../../app/forms/count'

const counted = (length: number) => Array.from({ length }, (_, index) => ({ variant: `V-${index + 1}`, name: '', expected: 1, value: 5 }))
const changed = (variant: string, stock: number) => Object.assign(new Error('conflict'), { data: { error: { code: 'conflict', details: { reason: 'stock_changed', variant, stock } } } })

describe('saving a count', () => {
  it('sends everything, at most 200 at once', async () => {
    const sizes: number[] = []
    const saved: string[] = []
    await saveCounts(counted(450), async (items) => {
      sizes.push(items.length)
      return { variants: items.map(({ variant, counted }) => ({ variant, stock: counted })) }
    }, variants => saved.push(...variants.map(({ variant }) => variant)))
    expect(sizes).toEqual([200, 200, 50])
    expect(new Set(saved).size).toBe(450)
  })

  it('leaves only the rest after a failure', async () => {
    const saved: string[] = []
    const send = async (items: { variant: string }[]) => {
      if (items.some(({ variant }) => variant === 'V-201')) throw changed('V-201', 3)
      return { variants: items.map(({ variant }) => ({ variant, stock: 5 })) }
    }
    await expect(saveCounts(counted(201), send, variants => saved.push(...variants.map(({ variant }) => variant)))).rejects.toThrow()
    expect(saved).toHaveLength(200)
  })

  it('passes over one that was saved before', async () => {
    const saved: string[] = []
    await saveCounts(counted(3), async (items) => {
      if (items.some(({ variant }) => variant === 'V-2')) throw changed('V-2', 5)
      return { variants: items.map(({ variant }) => ({ variant, stock: 5 })) }
    }, variants => saved.push(...variants.map(({ variant }) => variant)))
    expect(saved.sort()).toEqual(['V-1', 'V-2', 'V-3'])
  })
})
