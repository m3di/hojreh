import { z } from 'zod'
import { body, heading, hexColor, tone } from '../../../shared/theme/parts'
import { storedReference } from '../../../shared/references'
import { defineSection } from '../../../shared/theme/section'
import { translatedText } from '../../../shared/translated'

export const productSpotlight = defineSection({
  type: 'product-spotlight',
  description: 'One product in large, with buttons for its colors or models that change the photo on the spot.',
  settings: z.strictObject({
    product: storedReference('P', 'The product. Without one, or when it is hidden, the section is not shown').nullable().default(null),
    heading: heading.describe('Per language. The product\'s name when empty'),
    text: body.describe('Per language. The product\'s short text when empty'),
    option: z.string().max(40).meta({ optionOf: 'product' }).nullable().default(null)
      .describe('Key of the option to switch, such as color. The first one whose variants have photos when null'),
    looks: z.array(z.strictObject({
      label: translatedText(40).default({}).describe('Text on the button, per language, such as { "en": "Warm light" }'),
      image: storedReference('M', 'Photo of the product in this look'),
      color: hexColor.nullable().default(null).describe('A dot of this color beside the text'),
    })).max(8).default([]).describe('Photos to switch between, for looks that are not separate variants, such as the colors of one lamp. Used instead of option'),
    side: z.enum(['start', 'end']).default('start').describe('Side of the photo on wide screens. start is right in Persian and left in English'),
    tone: tone.default('night'),
  }),
  shown: ['heading', 'text', 'side', 'tone'],
  sample: { heading: { fa: 'امروز چه رنگی؟', en: 'Which color today?' } },
})
