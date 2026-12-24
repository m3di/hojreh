import { z } from 'zod'
import { mergePatch } from '../../../shared/merge-patch'
import { links } from '../../../shared/theme/parts'
import { sectionId } from '../../../shared/theme/section'
import { headerOptions, PAGE_IDS, themeDocument } from '../../../shared/theme/schema'
import type { PageId, SectionInstance, Theme } from '../../../shared/theme/schema'
import { sections as sectionTypes } from '../../../app/sections'
import { themeDraft } from '../../db/schema'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { writeDocumentRow } from '../document-row'
import { OperationError } from '../errors'
import { mediaNamedIn, requireMedia } from '../media/view'
import { requireCatalogReferences } from '../catalog/references'

/**
 * Small changes to the draft. Each reads and writes under the draft's lock, so an agent does not have to send
 * the whole document, or a revision, to be safe from overwriting somebody else's change.
 */
const base = { kind: 'write', permission: 'theme.write', risk: 'direct' } as const

export async function changeDraft(ctx: OperationContext, next: (current: Theme) => unknown, expectedRevision?: number) {
  let before: unknown
  const saved = await writeDocumentRow(ctx, themeDraft, themeDocument, {
    target: 'theme/draft', expectedRevision, next: (current) => {
      before = current
      return next(current)
    },
  })
  // Only what is new: a restored draft may name things that are gone, and must still be editable.
  const known = new Set(mediaNamedIn(before))
  await requireMedia(ctx, mediaNamedIn(saved.doc).filter(id => !known.has(id)))
  await requireCatalogReferences(ctx, before, saved.doc)
  return saved
}

const { height, menuButton, menuLabel, categories, phoneMenuButton, modeButton, sticky } = headerOptions.shape

export const setHeader = defineOperation({
  ...base,
  name: 'theme.set-header',
  description: 'Changes the header in the theme draft: its height, where the menu button sits and how categories show. Send only what should change.',
  destructive: false,
  // Without `.unwrap()` the defaults would overwrite whatever was not sent.
  input: z.strictObject({
    height: height.unwrap().optional(),
    menuButton: menuButton.unwrap().optional().describe('Where the button that opens the menu drawer sits. before-brand: before the shop name'),
    menuLabel: menuLabel.unwrap().optional(),
    categories: categories.unwrap().optional().describe('menu: in the drawer only. inline: always visible in the header row. strip: always visible in a row under the header'),
    phoneMenuButton: phoneMenuButton.unwrap().optional(),
    modeButton: modeButton.unwrap().optional(),
    sticky: sticky.unwrap().optional(),
  }).refine(input => Object.keys(input).length > 0, 'Send at least one of height, menuButton, menuLabel, categories, phoneMenuButton, modeButton, sticky'),
  async run(ctx, input) {
    const { doc, revision } = await changeDraft(ctx, current => mergePatch(current, { variants: { header: input } }))
    return { revision, header: doc.variants.header }
  },
})

export const setLinks = defineOperation({
  ...base,
  name: 'theme.set-links',
  description: 'Replaces the list of links in the header or in the footer of the theme draft. Their order is the order on the page; an empty list removes them. '
    + 'Links to something deleted or not published are left out of the shop until it is there. Columns with headings and trust seals are variants.footerColumns and variants.footerSeals of theme.update-draft.',
  destructive: false,
  input: z.strictObject({
    place: z.enum(['header', 'footer']).describe('header: at most 8. footer: at most 16'),
    links: links(16).unwrap().describe('All links, in order, such as [{ "link": "T-1" }, { "link": "/search", "label": { "en": "Find" } }]'),
  }),
  async run(ctx, { place, links }) {
    const name = place === 'header' ? 'headerLinks' : 'footerLinks'
    const { doc, revision } = await changeDraft(ctx, current => ({ ...current, variants: { ...current.variants, [name]: links } }))
    return { revision, place, links: doc.variants[name] }
  },
})

const reference = z.string().regex(/^[a-z]+\/[a-z][a-z0-9-]{0,39}$/, 'Use page/section, such as home/hero-1')

const place = {
  to: z.enum(['start', 'end']).optional().describe('The start or end of the page'),
  before: sectionId.optional().describe('The id of the section to stand before'),
  after: sectionId.optional().describe('The id of the section to stand after'),
}
type Place = { to?: 'start' | 'end', before?: string, after?: string }
const placesNamed = ({ to, before, after }: Place) => [to, before, after].filter(value => value !== undefined).length

const outline = (page: PageId, { doc, revision }: { doc: Theme, revision: number }) => ({
  revision,
  sections: doc.composition[page].sections.map(({ id, type, hidden }) => ({ reference: `${page}/${id}`, type, hidden })),
})

function split(value: string): { page: PageId, id: string } {
  const [page, id] = value.split('/') as [PageId, string]
  if (!PAGE_IDS.includes(page)) throw new OperationError('not_found', `There is no page ${page}. Pages: ${PAGE_IDS.join(', ')}`)
  return { page, id }
}

function indexOf(page: PageId, list: { id: string }[], id: string): number {
  const index = list.findIndex(section => section.id === id)
  if (index < 0) {
    const known = list.map(section => `${page}/${section.id}`).join(', ') || 'none'
    throw new OperationError('not_found', `There is no section ${page}/${id} in the draft. Sections: ${known}`)
  }
  return index
}

function insertAt<Item extends { id: string }>(page: PageId, list: Item[], item: Item, { to, before, after }: Place): Item[] {
  let index = to === 'start' ? 0 : list.length
  if (before !== undefined) index = indexOf(page, list, before)
  if (after !== undefined) index = indexOf(page, list, after) + 1
  return list.toSpliced(index, 0, item)
}

const withSections = (theme: Theme, page: PageId, list: unknown[]) =>
  ({ ...theme, composition: { ...theme.composition, [page]: { ...theme.composition[page], sections: list } } })

function freeId(list: { id: string }[], type: string): string {
  for (let number = 1; ; number++) {
    if (!list.some(section => section.id === `${type}-${number}`)) return `${type}-${number}`
  }
}

export const addSection = defineOperation({
  ...base,
  name: 'theme.add-section',
  description: 'Adds a section to a page of the theme draft, at its end unless a place is given. theme.describe with part "sections" lists the types and their settings.',
  destructive: false,
  input: z.strictObject({
    page: z.enum(PAGE_IDS),
    type: z.enum(sectionTypes.map(section => section.type) as [SectionInstance['type'], ...SectionInstance['type'][]]),
    id: sectionId.optional().describe('Made from the type when left out'),
    settings: z.record(z.string(), z.unknown()).default({}).describe('What this type takes: theme.describe with part "sections"'),
    ...place,
  }).refine(input => placesNamed(input) <= 1, 'Send only one of to, before, after'),
  async run(ctx, { page, type, id, settings, ...where }) {
    let added = ''
    const saved = await changeDraft(ctx, (current) => {
      const list = current.composition[page].sections
      added = id ?? freeId(list, type)
      return withSections(current, page, insertAt(page, list as { id: string }[], { id: added, type, settings } as { id: string }, where))
    })
    return { reference: `${page}/${added}`, ...outline(page, saved) }
  },
})

export const updateSection = defineOperation({
  ...base,
  name: 'theme.update-section',
  description: 'Changes the settings of one section in the theme draft, or hides or shows it.',
  destructive: false,
  input: z.strictObject({
    reference: reference.describe('Such as home/hero-1'),
    settings: z.record(z.string(), z.unknown()).optional()
      .describe('JSON merge patch: send only what changes. Lists are replaced whole; null returns a setting to its default. theme.describe with part "sections" has them'),
    hidden: z.boolean().optional(),
    expectedRevision: z.int().min(0).optional()
      .describe('The draft\'s revision that you read. When given, the change is refused if the draft changed since. Lists are replaced whole, so send it when you change one'),
  }).refine(input => input.settings || input.hidden !== undefined, 'Send settings or hidden'),
  async run(ctx, { reference: ref, settings = {}, hidden, expectedRevision }) {
    const { page, id } = split(ref)
    const { doc, revision } = await changeDraft(ctx, (current) => {
      const list = current.composition[page].sections
      const index = indexOf(page, list, id)
      const section = list[index]!
      return withSections(current, page, list.with(index, {
        ...section, hidden: hidden ?? section.hidden, settings: mergePatch(section.settings, settings),
      } as SectionInstance))
    }, expectedRevision)
    return { revision, section: doc.composition[page].sections.find(section => section.id === id) }
  },
})

export const moveSection = defineOperation({
  ...base,
  name: 'theme.move-section',
  description: 'Moves one section of the theme draft within its page.',
  destructive: false,
  input: z.strictObject({ reference: reference.describe('Such as home/hero-1'), ...place })
    .refine(input => placesNamed(input) === 1, 'Send exactly one of to, before, after'),
  async run(ctx, { reference: ref, ...where }) {
    const { page, id } = split(ref)
    if (where.before === id || where.after === id) throw new OperationError('invalid_input', 'A section cannot be placed next to itself')
    return outline(page, await changeDraft(ctx, (current) => {
      const list = current.composition[page].sections
      const index = indexOf(page, list, id)
      return withSections(current, page, insertAt(page, list.toSpliced(index, 1), list[index]!, where))
    }))
  },
})

export const removeSection = defineOperation({
  ...base,
  name: 'theme.remove-section',
  description: 'Removes one section from the theme draft with its settings. To keep it for later, hide it with theme.update-section.',
  destructive: true,
  input: z.strictObject({ reference: reference.describe('Such as home/hero-1') }),
  async run(ctx, { reference: ref }) {
    const { page, id } = split(ref)
    return outline(page, await changeDraft(ctx, (current) => {
      const list = current.composition[page].sections
      return withSections(current, page, list.toSpliced(indexOf(page, list, id), 1))
    }))
  },
})
