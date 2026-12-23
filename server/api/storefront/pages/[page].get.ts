import { getRouterParam } from 'h3'
import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getPage } from '../../../operations/storefront'
import { getPreviewPage } from '../../../operations/theme/preview'
import { markPreview, previewToken, runPreview } from '../../../preview'
import { runOperation } from '../../../runtime'

export default defineApi(async (event) => {
  const page = getRouterParam(event, 'page')
  const token = previewToken(event)
  if (token) {
    markPreview(event)
    const draft = await runPreview(getPreviewPage, { token, page })
    if (draft) return draft
  }
  return runOperation(getPage, { page }, VISITOR)
})
