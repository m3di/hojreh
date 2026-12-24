import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from './useOperation'

export type ProductRow = Serialized<OperationOutput<'catalog.list-products'>>['products'][number]

/** Products by reference, for forms that name them. `null` stands for one that is gone. */
export function useProductRows() {
  const known = useState<Record<string, ProductRow | null>>('product-rows', () => ({}))
  const operation = useOperation()
  async function need(ref: string | null | undefined) {
    if (!ref || ref in known.value) return
    const found = await operation('catalog.list-products', { query: ref, limit: 10 }).catch(() => null)
    if (found) known.value = { ...known.value, [ref]: found.products.find(item => item.ref === ref) ?? null }
  }
  return { known, need, remember: (row: ProductRow) => void (known.value = { ...known.value, [row.ref]: row }) }
}
