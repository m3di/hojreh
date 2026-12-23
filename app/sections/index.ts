import { catalogSections } from './areas/catalog'
import { contentSections } from './areas/content'

/** Every section a page can hold. The theme schema is built from these lists; keep Vue out of them. */
export const sections = [...contentSections, ...catalogSections] as const
