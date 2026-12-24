import type { OperationOutput } from '~~/server/operations'
import type { JsonSchema } from '~/forms/fields'
import { readForm, readSections } from '~/forms/fields'
import { changePatch } from '~/forms/values'
import type { Serialized } from './useOperation'

export type DraftTheme = Serialized<OperationOutput<'theme.get-draft'>>['theme']
interface SavedDraft { theme: DraftTheme, revision: number }

const COMPARED = 'panel-theme-compared'

/** What is not published yet. Every page about the look shows it. */
export function useDraftChanges() {
  const operation = useOperation()
  return useAsyncData(COMPARED, () => operation('theme.compare', {}), { deep: false })
}

export function useDraft() {
  const operation = useOperation()
  return {
    /** The forms of the theme, as its schema describes them. Sections and options that a release adds appear by themselves. */
    forms: () => useAsyncData('panel-theme-forms', async () => {
      const [style, variants, sections] = await Promise.all((['style', 'variants', 'sections'] as const)
        .map(part => operation('theme.describe', { part }).then(({ schema }) => schema as JsonSchema)))
      return { style: readForm(style!), variants: readForm(variants!), sections: readSections(sections!) }
    }, { deep: false }),

    /** After every change of the draft, so that the number of unpublished changes is right. */
    changed: () => refreshNuxtData(COMPARED),

    /** For undoing: turns the draft back into `before`, unless somebody changed it since `after`. */
    putBack: async (before: DraftTheme, after: SavedDraft) => {
      const patch = changePatch(after.theme, before)
      if (!patch) return
      await operation('theme.update-draft', { patch, expectedRevision: after.revision })
      await refreshNuxtData([COMPARED, 'panel-theme-draft'])
    },
  }
}

/** Opens the shop with the draft in a new tab, or the draft of one page. Returns the link, which also works for somebody else for a day. */
export function useDraftPreview() {
  const operation = useOperation()
  const { language } = useLanguage()
  const shop = useShop()
  return async (pageRef?: string) => {
    // Opened before waiting for the server: browsers block windows that open later.
    const page = window.open('', '_blank')
    try {
      const { url } = await operation('theme.preview', { language: shop.value.settings.languages.enabled.includes(language.value) ? language.value : undefined, page: pageRef })
      if (page) page.location.href = url
      else await navigateTo(url, { external: true })
      return url
    }
    catch (error) {
      page?.close()
      throw error
    }
  }
}
