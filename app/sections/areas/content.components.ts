import type { SectionComponents } from '../components'
import type { contentSections } from './content'

export const contentComponents: SectionComponents<typeof contentSections> = {
  'hero': defineAsyncComponent(() => import('../hero/HeroSection.vue')),
  'banner': defineAsyncComponent(() => import('../banner/BannerSection.vue')),
  'video-strip': defineAsyncComponent(() => import('../video-strip/VideoStrip.vue')),
  'trust-badges': defineAsyncComponent(() => import('../trust-badges/TrustBadges.vue')),
  'questions': defineAsyncComponent(() => import('../questions/QuestionList.vue')),
  'rich-text': defineAsyncComponent(() => import('../rich-text/RichText.vue')),
}
