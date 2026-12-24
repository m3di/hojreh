import { getQuery } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { listPublicProducts } from '../../../operations/catalog/storefront'
import { runOperation } from '../../../runtime'
import { queryLanguage, withFilters } from '../../../storefront-query'

/** All products, or with `q` those that a search finds. */
export default defineApi((event) => {
  const { q } = getQuery(event)
  return withFilters(event, filters => runOperation(listPublicProducts, {
    language: queryLanguage(event), query: q === undefined ? undefined : String(q).slice(0, 200), withFacets: true, ...filters,
  }, VISITOR))
})
