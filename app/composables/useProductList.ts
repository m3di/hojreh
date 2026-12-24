import { readListQuery, writeListQuery } from '#shared/list-query'
import type { ListQuery } from '#shared/list-query'
import type { ProductList } from '~~/server/operations/catalog/listing'

/** Lists as the visitor left them, with everything they had loaded, for when they come back. In the browser only. */
const kept = new Map<string, unknown>()

/**
 * A page with a list of products whose filters stand in the address. A change keeps the old products until the
 * new ones arrive, and going back shows the whole list again at once.
 */
export async function useProductList<Page extends { list: ProductList } | { type: 'redirect' }>(
  load: (query: Record<string, unknown>) => Promise<Page>,
) {
  const route = useRoute()
  const router = useRouter()
  let shown = route.fullPath
  const first = useAsyncData(`list:${route.path}`, async () => {
    const before = import.meta.client && wentBack() ? kept.get(route.fullPath) as Page | undefined : undefined
    return before ?? await load(route.query)
  })
  const { page, busy, loadingMore, failed, stale, replace, append } = listLoader(load)

  watch(() => route.fullPath, () => {
    shown = route.fullPath
    void replace(route.query)
  })
  onBeforeUnmount(() => {
    if (kept.size > 20) kept.clear()
    // Products that do not belong to this address, because their filters never arrived, are not worth keeping.
    if (!stale.value) kept.set(shown, page.value)
  })

  // Everything above belongs to the component, which Vue no longer knows after waiting.
  const { data, error } = await first
  if (error.value || !data.value) return showFailure(error.value)
  page.value = data.value as Page

  const filters = computed(() => readListQuery(route.query))
  const addressOf = (query: ListQuery) => ({ path: route.path, query: { ...route.query.q ? { q: route.query.q } : {}, ...writeListQuery(query) } })

  return {
    page,
    filters,
    busy,
    loadingMore,
    failed,
    change: (next: Partial<ListQuery>) => router.replace(addressOf({ ...filters.value, cursor: undefined, ...next })),
    /** The next page as a real address, for search engines and browsers without scripts. */
    moreAddress: (cursor: string) => addressOf({ ...filters.value, cursor }),
    more: () => append(route.query),
  }
}

export type ListState = Awaited<ReturnType<typeof useProductList>>
