/**
 * What a visitor filters and sorts a list by, as it stands in the address: `?available=1&min=…&max=…&sort=price-asc
 * &o.color=red,blue&cursor=…`, with prices in rials. The page and its API read the same query.
 */
export interface ListQuery {
  available: boolean
  minPrice?: number
  maxPrice?: number
  options: Record<string, string[]>
  sort?: ListSort
  cursor?: string
}

export const LIST_SORTS = ['newest', 'price-asc', 'price-desc'] as const
export type ListSort = typeof LIST_SORTS[number]

type RawQuery = Record<string, unknown>

const OPTION = /^[a-z0-9][a-z0-9-]{0,39}$/
const MAX_AMOUNT = 10_000_000_000_000

const first = (value: unknown) => String((Array.isArray(value) ? value[0] : value) ?? '')

function amount(value: unknown): number | undefined {
  const text = first(value)
  return /^\d{1,14}$/.test(text) && Number(text) <= MAX_AMOUNT ? Number(text) : undefined
}

/** Reads an address that anybody may have written: what makes no sense is ignored, so the page still opens. */
export function readListQuery(query: RawQuery): ListQuery {
  const options: ListQuery['options'] = {}
  for (const [name, value] of Object.entries(query)) {
    if (!name.startsWith('o.') || Object.keys(options).length === 5) continue
    const values = [...new Set(first(value).split(',').filter(item => OPTION.test(item)))].slice(0, 30)
    if (OPTION.test(name.slice(2)) && values.length) options[name.slice(2)] = values
  }
  return {
    available: first(query.available) === '1',
    minPrice: amount(query.min),
    maxPrice: amount(query.max),
    options,
    sort: LIST_SORTS.find(sort => sort === first(query.sort)),
    cursor: first(query.cursor).slice(0, 300) || undefined,
  }
}

/** The same in one fixed order, so that equal lists have equal addresses. */
export function writeListQuery({ available, minPrice, maxPrice, options, sort, cursor }: ListQuery): Record<string, string> {
  return {
    ...available ? { available: '1' } : {},
    ...minPrice === undefined ? {} : { min: String(minPrice) },
    ...maxPrice === undefined ? {} : { max: String(maxPrice) },
    ...Object.fromEntries(Object.keys(options).sort().filter(key => options[key]!.length).map(key => [`o.${key}`, [...options[key]!].sort().join(',')])),
    ...sort ? { sort } : {},
    ...cursor ? { cursor } : {},
  }
}

/** How many filters are on. Sorting and paging are not filters. */
export function countFilters({ available, minPrice, maxPrice, options }: ListQuery): number {
  return Number(available) + Number(minPrice !== undefined || maxPrice !== undefined) + Object.values(options).flat().length
}
