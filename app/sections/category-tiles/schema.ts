import { z } from 'zod'
import { heading, shape, tone } from '../../../shared/theme/parts'
import { storedReference } from '../../../shared/references'
import { defineSection } from '../../../shared/theme/section'

export const categoryTiles = defineSection({
  type: 'category-tiles',
  description: 'Categories as pictures with their names, so visitors see at first sight what the shop sells.',
  settings: z.strictObject({
    heading,
    categories: z.array(storedReference('C', 'Reference of a category')).max(24).default([])
      .describe('Which ones, in this order. All top categories when empty'),
    shape: shape.default('theme'),
    size: z.enum(['small', 'regular', 'large']).default('regular').describe('Size of the tiles, and so how many fit in a row'),
    layout: z.enum(['grid', 'scroll']).default('grid').describe('grid: all visible, in rows. scroll: one row that is swiped sideways'),
    names: z.enum(['below', 'inside']).default('below').describe('Name under the picture, or on its lower edge. Circles and scallops always have it below'),
    tileTone: tone.default('sunken').describe('Color behind a category without a picture, or with a transparent one'),
    tone: tone.default('plain'),
  }),
  shown: ['heading', 'shape', 'size', 'layout', 'names', 'tileTone', 'tone'],
  sample: { heading: { fa: 'دنبال چه هستید؟', en: 'What are you looking for?' } },
})
