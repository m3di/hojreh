import { isLanguage } from '#shared/languages'
import { loadMessages, loadPanelMessages } from '~/utils/messages'

/** Loads the text and menu a page needs before it is shown, and refuses languages the shop has not enabled. */
export default defineNuxtRouteMiddleware(async (to) => {
  if (isPanelPath(to.path)) return loadPanelMessages(usePanelLanguage().value)
  const { languages } = useShop().value.settings
  const language = isLanguage(to.params.lang) && languages.enabled.includes(to.params.lang) ? to.params.lang : null
  await Promise.all([loadMessages(language ?? languages.default, 'shop'), loadMenu(language ?? languages.default)])
  if (!language) return abortNavigation(createError({ statusCode: 404, statusMessage: 'Not found' }))
})
