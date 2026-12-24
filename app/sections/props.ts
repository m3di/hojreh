import type { SectionInstance } from '#shared/theme/schema'
import type { SectionData, SectionSettings } from '~~/server/operations/storefront/sections'

/** What `PageSections` gives to the component of each section. */
export interface SectionProps<Type extends SectionInstance['type']> {
  settings: SectionSettings<Type>
  data: SectionData<Type>
  /** The first of its page: its heading is the page's title, and its pictures load at once. */
  first: boolean
}
