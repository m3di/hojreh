import { z } from 'zod'
import { PRESET_IDS, THEME_PRESETS } from '../../../shared/theme/presets'
import { generatePalette } from '../../../shared/theme/palette'
import { defineOperation } from '../define'
import { noInput } from '../inputs'
import { changeDraft } from './draft'

export const listPresets = defineOperation({
  name: 'theme.list-presets',
  description: 'Ready-made looks for the whole shop, each with what it sets. theme.apply-preset puts one into the draft.',
  kind: 'read',
  input: noInput,
  permission: 'theme.read',
  risk: 'direct',
  run: async () => ({
    presets: PRESET_IDS.map((id) => {
      const { name, description, style, variants } = THEME_PRESETS[id]
      return { id, name, description, style, variants }
    }),
  }),
})

/** What the shop has written itself. A look has nothing to say about it. */
const CONTENT = ['footerText', 'headerLinks', 'footerLinks', 'footerColumns', 'footerSeals', 'productFacts', 'productBlocks'] as const

export const applyPreset = defineOperation({
  name: 'theme.apply-preset',
  description: 'Replaces the style and variants of the theme draft with a ready-made look. Sections, their texts and the '
    + 'footer text stay, and so do links, seals and the texts of product pages; a homepage without sections gets a few to start from. Then change single options as usual.',
  kind: 'write',
  input: z.strictObject({
    preset: z.enum(PRESET_IDS),
    keepColors: z.boolean().default(false).describe('Keep the colors of the draft instead of taking those of the preset'),
    expectedRevision: z.int().min(0).optional().describe('The draft revision you read. Refused if someone saved in between'),
  }),
  permission: 'theme.write',
  risk: 'direct',
  async run(ctx, { preset, keepColors, expectedRevision }) {
    const { style, variants, home } = THEME_PRESETS[preset]
    let addedSections = false
    const { doc, revision } = await changeDraft(ctx, (current) => {
      addedSections = !current.composition.home.sections.length
      return {
        ...current,
        style: keepColors ? { ...style, palette: current.style.palette } : style,
        variants: { ...variants, ...Object.fromEntries(CONTENT.map(name => [name, current.variants[name]])) },
        composition: addedSections ? { ...current.composition, home: { sections: home } } : current.composition,
      }
    }, expectedRevision)
    return { theme: doc, revision, addedSections, colorAdjustments: generatePalette(doc.style.palette).adjustments }
  },
})
