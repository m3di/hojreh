import { z } from 'zod'
import { body, buttons, heading, mediaReference, tone } from '../../../shared/theme/parts'
import { defineSection } from '../../../shared/theme/section'

export const banner = defineSection({
  type: 'banner',
  description: 'A colored block with a message, buttons and an optional photo: an offer, a gift guide or a season.',
  settings: z.strictObject({
    heading,
    text: body,
    buttons: buttons(4),
    image: mediaReference('Reference of a photo'),
    layout: z.enum(['beside', 'behind']).default('beside').describe('Photo next to the text, or behind it across the whole block'),
    width: z.enum(['contained', 'full']).default('contained').describe('A rounded block within the page, or a band from edge to edge'),
    tone: tone.default('primary-soft'),
  }),
  shown: ['heading', 'text', 'layout', 'width', 'tone'],
  sample: {
    heading: { fa: 'هدیه برای کسی که دوستش دارید', en: 'A gift for someone you love' },
    text: { fa: 'بودجه را انتخاب کنید.', en: 'Choose a budget.' },
    buttons: [
      { label: { fa: 'تا ۵۰۰ هزار تومان', en: 'Up to 500,000 toman' }, link: '/products?max=5000000' },
      { label: { fa: 'همه‌ی کالاها', en: 'All products' }, link: '/products' },
    ],
  },
})
