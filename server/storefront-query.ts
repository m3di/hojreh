import { getQuery } from 'h3'
import type { H3Event } from 'h3'
import { readListQuery } from '../shared/list-query'
import type { ListQuery } from '../shared/list-query'
import { OperationError } from './operations/errors'

/** The `language` of a storefront request, unchecked: the operation refuses what the shop does not have. */
export const queryLanguage = (event: H3Event) => getQuery(event).language

/** Runs a list with the filters in the address. A page link from before a change of sorting starts again. */
export async function withFilters<Output>(event: H3Event, run: (filters: ListQuery) => Promise<Output>): Promise<Output> {
  const filters = readListQuery(getQuery(event))
  try {
    return await run(filters)
  }
  catch (error) {
    if (filters.cursor && error instanceof OperationError && error.details?.reason === 'bad_cursor') return run({ ...filters, cursor: undefined })
    throw error
  }
}
