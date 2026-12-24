import { z } from 'zod'
import { tone } from '../../../shared/theme/parts'
import { defineSection } from '../../../shared/theme/section'
import { translatedText } from '../../../shared/translated'

export const richText = defineSection({
  type: 'rich-text',
  description: 'A heading with paragraphs of plain text. A blank line starts a new paragraph.',
  settings: z.strictObject({
    heading: translatedText(120).default({}).describe('Per language. Left out when empty'),
    body: translatedText(5000).default({}).describe('Plain text, per language'),
    align: z.enum(['start', 'center']).default('start'),
    tone: tone.default('plain'),
  }),
  shown: ['heading', 'body', 'align', 'tone'],
  sample: {
    heading: { fa: 'درباره‌ی ما', en: 'About us' },
    body: { fa: 'چند جمله درباره‌ی فروشگاه.', en: 'A few sentences about the shop.' },
  },
})
