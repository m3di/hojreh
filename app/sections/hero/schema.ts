import { z } from 'zod'
import { body, buttons, link, shape, tone } from '../../../shared/theme/parts'
import { storedReference } from '../../../shared/references'
import { defineSection } from '../../../shared/theme/section'
import { translatedText } from '../../../shared/translated'

export const hero = defineSection({
  type: 'hero',
  description: 'The opening of the homepage: a large heading with a sentence, buttons and up to two photos or videos. Use it once, first.',
  settings: z.strictObject({
    heading: translatedText(120).default({}).describe('The main message, per language. The shop name when empty'),
    text: body,
    buttons: buttons(3),
    layout: z.enum(['beside', 'below', 'cover']).default('beside')
      .describe('beside: text next to the pictures. below: centered text above them. cover: text on top of the first picture, which fills the width'),
    height: z.enum(['compact', 'regular', 'tall']).default('regular').describe('How much of the first screen it takes. On phones only cover differs between regular and tall: the others are as high as their content'),
    tone: tone.default('accent-soft'),
    media: z.array(z.strictObject({
      media: storedReference('M', 'Reference of an image or video. A video plays silently while it is visible'),
      shape: shape.default('theme'),
      link: link.nullable().default(null),
    })).max(2).default([]).describe('The first is larger. cover shows only the first, without its shape and link'),
  }),
  shown: ['heading', 'text', 'layout', 'height', 'tone'],
  sample: {
    heading: { fa: 'چیزهای ساده برای هر روز', en: 'Simple things for every day' },
    text: { fa: 'چند جمله درباره‌ی آنچه می‌فروشید.', en: 'A sentence or two about what you sell.' },
    buttons: [{ label: { fa: 'دیدن کالاها', en: 'See the products' }, link: '/products' }],
  },
})
