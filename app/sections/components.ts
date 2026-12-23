import type { Component } from 'vue'
import type { SectionInstance } from '#shared/theme/schema'
import { catalogComponents } from './areas/catalog.components'
import { contentComponents } from './areas/content.components'

/** One component for each section type in an area's list. */
export type SectionComponents<List extends readonly { type: string }[]> = Record<List[number]['type'], Component>

/** Loaded on demand, so a page ships only the sections it uses. */
export const sectionComponents: Record<SectionInstance['type'], Component> = { ...contentComponents, ...catalogComponents }
