import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from './useOperation'

export type ProductPageData = Serialized<OperationOutput<'storefront.get-product'>>
export type ProductNotes = OperationOutput<'storefront.get-product-notes'>
export type CategoryPageData = Serialized<OperationOutput<'storefront.get-category'>>
export type ProductsPageData = Serialized<OperationOutput<'storefront.list-products'>>
export type ContentPageData = Serialized<OperationOutput<'storefront.get-content-page'>>
export type HomePageData = Serialized<OperationOutput<'storefront.get-page'>>
export type MenuItem = OperationOutput<'storefront.get-menu'>['categories'][number]

type Query = Record<string, unknown>

/** Answers asked for before a click. In the browser only: on the server they would be shared between visitors. */
const early = new Map<string, { at: number, answer: Promise<unknown> }>()
const EARLY_LIFE = 20_000

const addressOf = (path: string, query: Query) => {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)])
  return `/api/storefront/${path}?${new URLSearchParams(given)}`
}

/** Reads the storefront's API. `prefetch` starts a request that the page then finds under way. */
export function useStorefront() {
  const request = useRequestFetch() as (address: string) => Promise<unknown>
  const { language } = useLanguage()
  const get = <Data>(address: string) => request(address) as Promise<Data>

  return {
    load<Data>(path: string, query: Query = {}): Promise<Data> {
      const address = addressOf(path, { language: language.value, ...query })
      if (import.meta.server) return get<Data>(address)
      const known = early.get(address)
      early.delete(address)
      return known && Date.now() - known.at < EARLY_LIFE ? known.answer as Promise<Data> : get<Data>(address)
    },
    prefetch(path: string, query: Query = {}): void {
      if (import.meta.server || savesData()) return
      const address = addressOf(path, { language: language.value, ...query })
      const known = early.get(address)
      if (known && Date.now() - known.at < EARLY_LIFE) return
      if (early.size > 20) early.clear()
      const answer = get(address)
      // The page asks again and shows the problem, if there still is one.
      answer.catch(() => early.delete(address))
      early.set(address, { at: Date.now(), answer })
    },
  }
}

/** The visitor asked the browser to use little data. */
export function savesData(): boolean {
  return !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
}

/** Turns a failed request into the error page with the same status. */
export function showFailure(error: unknown): never {
  const statusCode = (error as { statusCode?: number } | null)?.statusCode ?? 500
  // On the server every error ends the page, and a fatal one is also logged with its stack. Addresses that lead nowhere
  // are no news, and anybody could fill the log with them. In the browser only a fatal one shows the error page.
  const isNews = statusCode >= 500
  // An address too long or too odd for a page is simply not one of ours.
  throw createError({ statusCode: statusCode === 400 ? 404 : statusCode, statusMessage: 'Not available', fatal: isNews || import.meta.client })
}
