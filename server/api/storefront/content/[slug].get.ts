import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getContentPage } from '../../../operations/storefront/pages'
import { getPreviewContentPage } from '../../../operations/theme/preview'
import { markPreview, previewToken, runPreview } from '../../../preview'
import { runOperation } from '../../../runtime'
import { queryLanguage } from '../../../storefront-query'

export default defineApi(async (event) => {
  const input = { language: queryLanguage(event), slug: getRouterParam(event, 'slug', { decode: true }) }
  const token = previewToken(event)
  if (token) {
    markPreview(event)
    const draft = await runPreview(getPreviewContentPage, { token, ...input })
    if (draft) return draft
  }
  return runOperation(getContentPage, input, VISITOR)
})
