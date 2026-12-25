import { defineApi } from '../../http'
import { VISITOR } from '../../operations/actor'
import { getProductNotes } from '../../operations/storefront'
import { getPreviewProductNotes } from '../../operations/theme/preview'
import { markPreview, previewToken, runPreview } from '../../preview'
import { runOperation } from '../../runtime'
import { queryLanguage } from '../../storefront-query'

export default defineApi(async (event) => {
  const language = queryLanguage(event)
  const token = previewToken(event)
  if (token) {
    markPreview(event)
    const draft = await runPreview(getPreviewProductNotes, { token, language })
    if (draft) return draft
  }
  return runOperation(getProductNotes, { language }, VISITOR)
})
