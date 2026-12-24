import { z } from 'zod'
import { heading } from '../../../shared/theme/parts'
import { storedReference } from '../../../shared/references'
import { defineSection } from '../../../shared/theme/section'
import { translatedText } from '../../../shared/translated'

export const videoStrip = defineSection({
  type: 'video-strip',
  description: 'A row of short videos that play silently while they are visible, each with an optional product to open.',
  settings: z.strictObject({
    heading,
    videos: z.array(z.strictObject({
      video: storedReference('M', 'Reference of a video. Give the video a poster image, which is shown before it plays'),
      product: storedReference('P', 'Product that the video shows. Its name and price stand on the video').nullable().default(null),
      caption: translatedText(80).default({}).describe('Instead of the product\'s name, or without a product'),
    })).max(12).default([]),
    format: z.enum(['portrait', 'square', 'landscape']).default('portrait').describe('Shape of the videos: 9:16, 1:1 or 16:9. They are cropped to it'),
  }),
  shown: ['heading', 'format'],
  sample: { heading: { fa: 'از نزدیک ببینید', en: 'See them up close' } },
})
