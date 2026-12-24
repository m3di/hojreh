import { defineApi } from '../../http'
import { VISITOR } from '../../operations/actor'
import { getMenu } from '../../operations/catalog/storefront'
import { runOperation } from '../../runtime'
import { queryLanguage } from '../../storefront-query'

export default defineApi(event => runOperation(getMenu, { language: queryLanguage(event) }, VISITOR))
