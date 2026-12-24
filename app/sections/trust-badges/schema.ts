import { z } from 'zod'
import { heading, tone } from '../../../shared/theme/parts'
import { defineSection } from '../../../shared/theme/section'
import { translatedText } from '../../../shared/translated'

export const BADGE_ICONS = ['delivery', 'return', 'secure', 'payment', 'support', 'original', 'quality', 'gift', 'handmade', 'location', 'time'] as const

export const trustBadges = defineSection({
  type: 'trust-badges',
  description: 'Short promises side by side, each with an icon: delivery, returns, secure payment, support. Write only what the shop really offers.',
  settings: z.strictObject({
    heading,
    items: z.array(z.strictObject({
      icon: z.enum(BADGE_ICONS),
      title: translatedText(60).default({}).describe('A few words, per language, such as { "en": "Free returns" }'),
      text: translatedText(160).default({}).describe('One short sentence, per language'),
    })).max(8).default([]).describe('Three or four look best'),
    layout: z.enum(['stacked', 'beside']).default('stacked').describe('Icon above the centered text, or beside it'),
    tone: tone.default('plain'),
  }),
  shown: ['heading', 'items', 'layout', 'tone'],
  sample: {
    items: [
      { icon: 'delivery', title: { fa: 'ارسال به همه‌جا', en: 'Delivery everywhere' }, text: { fa: 'زمان و هزینه‌ی ارسال را اینجا بنویسید.', en: 'Say here how long it takes and what it costs.' } },
      { icon: 'return', title: { fa: 'بازگشت کالا', en: 'Returns' }, text: { fa: 'شرایط بازگشت را کوتاه بنویسید.', en: 'Put your conditions in one sentence.' } },
      { icon: 'support', title: { fa: 'پشتیبانی', en: 'Support' }, text: { fa: 'راه تماس و ساعت پاسخ‌گویی.', en: 'How to reach you, and when.' } },
    ],
  },
})
