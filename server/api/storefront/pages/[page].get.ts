import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getPage } from '../../../operations/storefront'
import { getPreviewPage } from '../../../operations/theme/preview'
import { markPreview, previewToken, runPreview } from '../../../preview'
import { runOperation } from '../../../runtime'
import { queryLanguage } from '../../../storefront-query'

export default defineApi(async (event) => {
  const page = getRouterParam(event, 'page')
  const language = queryLanguage(event)
  const token = previewToken(event)
  if (token) {
    markPreview(event)
    const draft = await runPreview(getPreviewPage, { token, page, language })
    if (draft) return draft
  }
  return runOperation(getPage, { page, language }, VISITOR)
})
