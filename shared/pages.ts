import { z } from 'zod'
import type { DocumentDefinition } from './documents'
import { sectionList } from './theme/schema'
import { translatedText } from './translated'

/** What a page of the shop's own holds. Its body is a list of sections, so no HTML is ever stored or shown. */
const pageSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  title: translatedText(160).default({}),
  slug: translatedText(200).default({}),
  seoTitle: translatedText(120).default({}),
  seoDescription: translatedText(320).default({}),
  sections: sectionList,
})

export type PageContent = z.output<typeof pageSchema>

export const pageDocument: DocumentDefinition<typeof pageSchema> = { name: 'page', version: 1, schema: pageSchema, migrations: {} }
