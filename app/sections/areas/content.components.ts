import type { SectionComponents } from '../components'
import type { contentSections } from './content'

export const contentComponents: SectionComponents<typeof contentSections> = {
  'rich-text': defineAsyncComponent(() => import('../rich-text/RichText.vue')),
}
