import { z } from 'zod'
import { folds, heading, tone } from '../../../shared/theme/parts'
import { defineSection } from '../../../shared/theme/section'

export const questions = defineSection({
  type: 'questions',
  description: 'Questions that open to show their answer, such as on a page about shipping and returns.',
  settings: z.strictObject({
    heading,
    questions: folds(40).describe('title: the question. body: the answer in plain text; a blank line starts a new paragraph'),
    openFirst: z.boolean().default(false).describe('Show the first answer from the start'),
    tone: tone.default('plain'),
  }),
  shown: ['heading', 'questions', 'openFirst', 'tone'],
  sample: {
    heading: { fa: 'پرسش‌های پرتکرار', en: 'Common questions' },
    questions: [
      { title: { fa: 'سفارشم کی می‌رسد؟', en: 'When will my order arrive?' }, body: { fa: 'زمان ارسال را اینجا بنویسید.', en: 'Say here how long delivery takes.' } },
      { title: { fa: 'چطور کالا را برگردانم؟', en: 'How do I send something back?' }, body: { fa: 'شرایط بازگشت را اینجا بنویسید.', en: 'Put your conditions for returns here.' } },
    ],
  },
})
