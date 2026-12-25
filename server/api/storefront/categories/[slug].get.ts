import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getPublicCategory } from '../../../operations/catalog/storefront'
import { runOperation } from '../../../runtime'
import { queryLanguage, withFilters } from '../../../storefront-query'

export default defineApi(event => withFilters(event, filters => runOperation(getPublicCategory, {
  language: queryLanguage(event), slug: getRouterParam(event, 'slug', { decode: true }), ...filters,
}, VISITOR)))
