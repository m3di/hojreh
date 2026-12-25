import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from './useOperation'

export type Basket = Serialized<OperationOutput<'basket.get'>>
export type BasketLine = Basket['lines'][number]

/** One change at a time, in the order of the taps. In the browser only. */
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0

/**
 * The visitor's basket. Every answer of the server replaces it whole. A new quantity shows at once and goes back, with
 * a reason, when the server refuses it. Sums are only ever those of the server: `busy` says that new ones are coming.
 */
export function useBasket() {
  const basket = useState<Basket | null>('basket', () => null)
  const open = useState('basket-open', () => false)
  const busy = useState('basket-busy', () => false)
  const problem = useState<string | null>('basket-problem', () => null)
  /** For the number on the button. Unknown until the page runs in the browser: the server keeps it out of cached pages. */
  const pieces = useState<number | null>('basket-count', () => null)
  const { load } = useStorefront()
  const { language } = useLanguage()
  const explain = useProblem()

  function take(value: Basket) {
    basket.value = value
    pieces.value = value.count
  }

  async function change(action: 'add' | 'set' | 'accept' | 'discount', body: object): Promise<Basket> {
    waiting++
    busy.value = true
    problem.value = null
    const work = queue.then(() => $fetch<Basket>(`/api/storefront/basket/${action}`, { method: 'POST', body: { language: language.value, ...body } }))
    queue = work.catch(() => {})
    try {
      const answer = await work
      // More taps are on their way: the last answer is the one to show.
      if (waiting === 1) take(answer)
      return answer
    }
    finally {
      if (--waiting === 0) busy.value = false
    }
  }

  async function refresh() {
    take(await load<Basket>('basket'))
  }

  return {
    basket,
    open,
    busy: readonly(busy),
    problem,
    pieces,
    refresh,
    readCount() {
      const own = /(?:^|; )hojreh-basket-count=(\d+)/.exec(document.cookie)?.[1]
      pieces.value ??= Number(own ?? 0)
    },
    add: (variant: string, quantity: number) => change('add', { variant, quantity }),
    async set(line: BasketLine, quantity: number) {
      const target = basket.value?.lines.find(item => item.variant === line.variant)
      if (target) target.quantity = quantity
      try {
        await change('set', { variant: line.variant, quantity })
      }
      catch (error) {
        problem.value = explain(error)
        await refresh().catch(() => {})
      }
    },
    accept: () => change('accept', {}).catch((error) => { problem.value = explain(error) }),
    /** Throws, since the form of the code shows what is wrong with it. */
    discount: (code: string | null) => change('discount', { code }),
  }
}
