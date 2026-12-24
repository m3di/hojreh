import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getPublicProduct } from '../../../operations/catalog/storefront'
import { runOperation } from '../../../runtime'
import { queryLanguage } from '../../../storefront-query'

export default defineApi(event => runOperation(getPublicProduct, {
  language: queryLanguage(event), slug: getRouterParam(event, 'slug', { decode: true }),
}, VISITOR))
