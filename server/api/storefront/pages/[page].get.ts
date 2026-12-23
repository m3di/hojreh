import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getPage } from '../../../operations/storefront'
import { runOperation } from '../../../runtime'

export default defineApi(event => runOperation(getPage, { page: getRouterParam(event, 'page') }, VISITOR))
