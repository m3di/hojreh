import { z } from 'zod'
import { heading, link } from '../../../shared/theme/parts'
import { storedReference } from '../../../shared/references'
import { defineSection } from '../../../shared/theme/section'

export const productRow = defineSection({
  type: 'product-row',
  description: 'Product cards: the newest ones, those of a category, or ones you pick.',
  settings: z.strictObject({
    heading,
    source: z.enum(['newest', 'category', 'chosen']).default('newest').describe('category needs category, chosen needs products'),
    category: storedReference('C', 'For source category: products from it and below it, newest first').nullable().default(null),
    products: z.array(storedReference('P', 'Reference of a product')).max(24).default([])
      .describe('For source chosen, in this order. Drafts and deleted ones are left out'),
    count: z.int().min(1).max(24).default(8).describe('At most this many products'),
    layout: z.enum(['grid', 'scroll']).default('grid').describe('grid: in rows. scroll: one row that is swiped sideways'),
    showAll: z.boolean().default(true).describe('Link to the category, or to all products'),
    showAllLink: link.nullable().default(null).describe('Where that link leads instead, such as a category (C-3) or a path (/products?max=7000000). Nothing is linked when it is hidden or deleted'),
  }).refine(value => value.source !== 'category' || value.category !== null, 'source category needs a category, such as C-3')
    .refine(value => value.source !== 'chosen' || value.products.length > 0, 'source chosen needs products, such as ["P-12"]'),
  shown: ['heading', 'layout', 'showAll'],
  sample: { heading: { fa: 'تازه‌ها', en: 'New arrivals' }, count: 4 },
})
