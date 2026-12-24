import { ref, shallowRef } from 'vue'
import type { ShallowRef } from 'vue'

interface List { next: string | null, products: unknown[] }
type Query = Record<string, unknown>

/**
 * Loads a list with changing filters, one request at a time. The answer of an earlier request that arrives late is thrown
 * away, and more products are only ever added to the list they continue.
 */
export function listLoader<Page extends { list: List } | { type: 'redirect' }>(load: (query: Query) => Promise<Page>) {
  const page = shallowRef() as ShallowRef<Page>
  const busy = ref(false)
  const loadingMore = ref(false)
  const failed = ref(false)
  /** The page still shows an earlier list, because the one that was asked for is on its way or failed. */
  const stale = ref(false)
  let latest = 0

  async function run(query: Query, take: (next: Page) => Page) {
    const mine = ++latest
    failed.value = false
    try {
      const next = await load(query)
      if (mine !== latest) return
      page.value = take(next)
      stale.value = false
    }
    catch {
      if (mine === latest) failed.value = true
    }
    finally {
      if (mine === latest) busy.value = loadingMore.value = false
    }
  }

  function replace(query: Query) {
    busy.value = stale.value = true
    loadingMore.value = false
    return run(query, next => next)
  }

  async function append(query: Query) {
    const { value } = page
    if (busy.value || loadingMore.value || !('list' in value) || !value.list.next) return
    // The last change of filters failed, so the products on the page are not the start of this list. Try that again.
    if (stale.value) return replace(query)
    loadingMore.value = true
    const before = value.list.products
    await run({ ...query, cursor: value.list.next }, next =>
      'list' in next ? { ...next, list: { ...next.list, products: [...before, ...next.list.products] } } : next)
  }

  return { page, busy, loadingMore, failed, stale, replace, append }
}
