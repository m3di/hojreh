import { savedBefore } from '../utils/attempts'
import { apiFailure } from '../utils/failure'

/** A number typed while counting, with what the shop showed at that moment. It is kept when the list shows other things. */
export interface Counted { variant: string, name: string, expected: number, value: number }

type Item = { variant: string, expected: number, counted: number }
type Saved = { variants: { variant: string, stock: number }[] }
type Send = (items: Item[]) => Promise<Saved>

/** As many as the server takes at once. Each part is saved whole or not at all. */
const PART = 200

/**
 * Saves everything that was counted. `onSaved` hears of each part, so that after a failure only the rest is left. One
 * that already has the counted number is done: it was saved before, and only the answer got lost.
 */
export async function saveCounts(counted: Counted[], send: Send, onSaved: (variants: { variant: string, stock: number }[]) => void): Promise<void> {
  for (let start = 0; start < counted.length; start += PART) {
    let part = counted.slice(start, start + PART)
    while (part.length) {
      try {
        onSaved((await send(part.map(({ variant, expected, value }) => ({ variant, expected, counted: value })))).variants)
        break
      }
      catch (error) {
        // A number was corrected after its answer got lost. The first one was saved, so the correction starts from there.
        const saved = savedBefore<Saved>(error)
        if (saved) {
          onSaved(saved.variants)
          const now = new Map(saved.variants.map(({ variant, stock }) => [variant, stock]))
          part = part.map(item => ({ ...item, expected: now.get(item.variant) ?? item.expected })).filter(item => now.get(item.variant) !== item.value)
          continue
        }
        const { details = {} } = apiFailure(error)
        const isDone = ({ variant, value }: Counted) => details.reason === 'stock_changed' && variant === details.variant && value === details.stock
        const done = part.find(isDone)
        if (!done) throw error
        onSaved([{ variant: done.variant, stock: done.value }])
        part = part.filter(item => item !== done)
      }
    }
  }
}
