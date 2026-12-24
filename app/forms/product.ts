import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import type { Language } from '#shared/languages'
import type { OptionChoice, OptionValue } from '#shared/options'
import { toSlug } from '#shared/search'
import type { Translated } from '#shared/translated'
import type { Problem } from '~/utils/failure'
import { isEqual } from './values'

export interface VariantForm {
  /** Absent for one that is not saved yet. */
  ref?: string
  options: Record<string, string>
  /** In rial. Null while empty, NaN for text that is no amount. */
  price: number | null
  compareAtPrice: number | null
  sku: string
  /** Only for a new variant: afterwards stock changes through movements. */
  stock: number | null
  active: boolean
  image: string | null
}

export interface ProductForm {
  title: Translated
  shortText: Translated
  description: Translated
  slug: Translated
  seoTitle: Translated
  seoDescription: Translated
  status: 'draft' | 'active' | 'archived'
  categories: string[]
  media: string[]
  specifications: { label: Translated, value: Translated }[]
  options: OptionChoice[]
  variants: VariantForm[]
}

type ProductView = Serialized<OperationOutput<'catalog.save-product'>>

export const emptyVariant = (): VariantForm => ({ options: {}, price: null, compareAtPrice: null, sku: '', stock: null, active: true, image: null })

export const emptyProduct = (): ProductForm => ({
  title: {}, shortText: {}, description: {}, slug: {}, seoTitle: {}, seoDescription: {},
  status: 'draft', categories: [], media: [], specifications: [], options: [], variants: [emptyVariant()],
})

export function toProductForm(view: Omit<ProductView, 'media'> & { media: string[] }): ProductForm {
  const { title, shortText, description, slug, seoTitle, seoDescription, status, categories, media, specifications, options, variants } = view
  return {
    title, shortText, description, slug, seoTitle, seoDescription, status, categories, media, specifications, options,
    // Its stock is left out: it moves with every sale, and is changed elsewhere.
    variants: variants.map(({ ref, options, price, compareAtPrice, sku, active, image }) =>
      ({ ref, options, price, compareAtPrice, sku: sku ?? '', stock: null, active, image })),
  }
}

// Options and variants

type Choices = Pick<ProductForm, 'options' | 'variants'>

const combination = (options: OptionChoice[], variant: VariantForm) => JSON.stringify(options.map(({ key }) => variant.options[key]))

/** One like another, but not saved, and without what belongs to a single thing on the shelf. */
const sibling = (variant: VariantForm, options: Record<string, string>): VariantForm => ({ ...variant, ref: undefined, sku: '', stock: null, image: null, options })

/** Keeps the first of every combination, and a saved one rather than a new one. */
function withoutRepeats(options: OptionChoice[], variants: VariantForm[]): VariantForm[] {
  const groups = Map.groupBy(variants, variant => combination(options, variant))
  return [...groups.values()].map(group => group.find(variant => variant.ref) ?? group[0]!)
}

const place = (options: OptionChoice[], variant: VariantForm) =>
  options.reduce((sum, { key, values }) => sum * (values.length + 1) + values.findIndex(value => value.key === variant.options[key]), 0)

/** In the order in which the options and their values stand. */
const inOrder = (options: OptionChoice[], variants: VariantForm[]) => variants.toSorted((a, b) => place(options, a) - place(options, b))

/** Adds an option without values. It counts only once it has one. */
export function addOption({ options, variants }: Choices, option: Pick<OptionChoice, 'key' | 'name'>): Choices {
  if (options.some(({ key }) => key === option.key)) return { options, variants }
  return { options: [...options, { key: option.key, name: option.name, values: [] }], variants }
}

/**
 * Adds a value. The first one of an option goes to every variant there is, which keeps their price and stock. A further
 * one gives a new variant for each combination of the other options.
 */
export function addValue({ options, variants }: Choices, optionKey: string, value: OptionValue): Choices {
  const option = options.find(({ key }) => key === optionKey)
  if (!option || option.values.some(({ key }) => key === value.key)) return { options, variants }
  const next = options.map(item => item === option ? { ...item, values: [...item.values, value] } : item)
  const added = option.values.length
    ? variants.map(variant => sibling(variant, { ...variant.options, [optionKey]: value.key }))
    : []
  const kept = option.values.length ? variants : variants.map(variant => ({ ...variant, options: { ...variant.options, [optionKey]: value.key } }))
  return { options: next, variants: inOrder(next, withoutRepeats(next, [...kept, ...added])) }
}

export function removeOption({ options, variants }: Choices, optionKey: string): Choices {
  const next = options.filter(({ key }) => key !== optionKey)
  const stripped = variants.map(variant => ({ ...variant, options: Object.fromEntries(Object.entries(variant.options).filter(([key]) => key !== optionKey)) }))
  return { options: next, variants: withoutRepeats(next, stripped) }
}

export function removeValue(choices: Choices, optionKey: string, valueKey: string): Choices {
  const option = choices.options.find(({ key }) => key === optionKey)
  // Without its last value the option chooses nothing, but the variants are still what is sold.
  if (option?.values.length === 1) return removeOption(choices, optionKey)
  return {
    options: choices.options.map(item => item === option ? { ...item, values: item.values.filter(({ key }) => key !== valueKey) } : item),
    variants: choices.variants.filter(variant => variant.options[optionKey] !== valueKey),
  }
}

/** Saved variants that the form no longer has, and that saving would delete with their stock history. */
export const removedVariants = (before: VariantForm[], after: VariantForm[]) =>
  before.flatMap(({ ref }) => ref && !after.some(item => item.ref === ref) ? [ref] : [])

// Checking and sending

const isBlank = (text: Translated) => !Object.values(text).some(value => value?.trim())

export function checkProduct(form: ProductForm): Record<string, Problem> {
  const problems: Record<string, Problem> = {}
  if (isBlank(form.title)) problems.title = { key: 'errors.issue.name_needed' }
  form.specifications.forEach(({ label, value }, index) => {
    if (isBlank(label) && !isBlank(value)) problems[`specifications.${index}.label`] = { key: 'errors.issue.required' }
    if (isBlank(value) && !isBlank(label)) problems[`specifications.${index}.value`] = { key: 'errors.issue.required' }
  })
  form.options.forEach((option, index) => {
    if (isBlank(option.name)) problems[`options.${index}.name`] = { key: 'errors.issue.required' }
    option.values.forEach((value, place) => {
      if (isBlank(value.label)) problems[`options.${index}.values.${place}.label`] = { key: 'errors.issue.required' }
    })
  })
  const codes = form.variants.map(({ sku }) => sku.trim().toLowerCase())
  form.variants.forEach(({ price, compareAtPrice, stock }, index) => {
    const at = (name: string) => `variants.${index}.${name}`
    if (price === null) problems[at('price')] = { key: 'errors.issue.price_needed' }
    else if (Number.isNaN(price)) problems[at('price')] = { key: 'errors.issue.not_amount' }
    if (compareAtPrice !== null) {
      if (Number.isNaN(compareAtPrice)) problems[at('compareAtPrice')] = { key: 'errors.issue.not_amount' }
      else if (price !== null && compareAtPrice <= price) problems[at('compareAtPrice')] = { key: 'errors.reason.bad_compare_at_price' }
    }
    if (stock !== null && (Number.isNaN(stock) || stock < 0)) problems[at('stock')] = { key: 'errors.issue.not_count' }
    const code = codes[index]
    if (code && codes.indexOf(code) !== index) problems[at('sku')] = { key: 'errors.issue.sku_repeated' }
  })
  return problems
}

/** Where in the form a refusal belongs that is about one field. */
export function explainProductFailure(details: Record<string, unknown> | undefined, issues: Record<string, Problem>, form: ProductForm): Record<string, Problem> {
  // The server gets options and variants inside `choices`.
  const problems = Object.fromEntries(Object.entries(issues).map(([path, problem]) => [path.replace(/^choices\./, ''), problem]))
  if (details?.reason === 'sku_taken') {
    const wanted = String(details.sku).toLowerCase()
    const index = form.variants.findLastIndex(({ sku }) => sku.trim().toLowerCase() === wanted)
    if (index >= 0) problems[`variants.${index}.sku`] = { key: 'errors.reason.sku_taken', values: { sku: String(details.sku), usedBy: String(details.usedBy ?? '') } }
  }
  if (details?.reason === 'slug_taken') {
    const language = (Object.keys(form.slug) as Language[]).find(code => toSlug(form.slug[code] ?? '', 80) === details.slug)
    problems[language ? `slug.${language}` : 'slug'] = { key: 'errors.reason.slug_taken', values: { slug: String(details.slug), usedBy: String(details.usedBy) } }
  }
  return problems
}

const usedOptions = (options: OptionChoice[]) => options.filter(option => option.values.length)

const variantInput = ({ options, price, compareAtPrice, sku, stock, active, image, ref }: VariantForm) => ({
  options, price: price!, compareAtPrice, sku: sku.trim() || null, active, image,
  // The stock of a saved variant is none of this form's business.
  ...ref ? { variant: ref } : { stock: stock ?? 0 },
})

const filledSpecifications = (list: ProductForm['specifications']) => list.filter(({ label }) => !isBlank(label))

const filled = (text: Translated) => Object.fromEntries(Object.entries(text).filter(([, value]) => value?.trim())) as Translated

/** Everything of a new product. An address nobody typed is left to the server, which makes it from the title. */
export function toCreateInput(form: ProductForm): OperationInput<'catalog.create-product'> {
  const { options, variants, specifications, slug, ...rest } = form
  return { ...rest, slug: filled(slug), specifications: filledSpecifications(specifications), options: usedOptions(options), variants: variants.map(variantInput) }
}

const TEXTS = ['title', 'shortText', 'description', 'slug', 'seoTitle', 'seoDescription'] as const

/** Only the languages that changed. An emptied one is sent as null, which removes it. */
function changedTexts(before: Translated, after: Translated) {
  const codes = [...new Set([...Object.keys(before), ...Object.keys(after)])] as Language[]
  const changed = codes.filter(code => (before[code] ?? '') !== (after[code] ?? ''))
  return changed.length ? Object.fromEntries(changed.map(code => [code, after[code]?.trim() || null])) : undefined
}

export function toSaveInput(product: string, expectedRevision: number, before: ProductForm, after: ProductForm): OperationInput<'catalog.save-product'> {
  const input: OperationInput<'catalog.save-product'> = { product, expectedRevision }
  for (const name of TEXTS) {
    const changed = changedTexts(before[name], after[name])
    if (changed) input[name] = changed
  }
  if (after.status !== before.status) input.status = after.status
  if (!isEqual(after.categories, before.categories)) input.categories = after.categories
  if (!isEqual(after.media, before.media)) input.media = after.media
  if (!isEqual(after.specifications, before.specifications)) input.specifications = filledSpecifications(after.specifications)
  if (!isEqual(after.options, before.options) || !isEqual(after.variants, before.variants)) {
    input.choices = {
      options: usedOptions(after.options),
      variants: after.variants.map(variantInput),
      remove: removedVariants(before.variants, after.variants),
    }
  }
  return input
}
