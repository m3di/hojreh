import { z } from 'zod'
import { isPlainAddress, PLAIN_ADDRESS } from '../links'
import { storedReference } from '../references'
import { translatedText } from '../translated'

/** Settings that several sections share, so that the same thing has the same name and values everywhere. */

export const TONES = ['plain', 'sunken', 'primary-soft', 'accent-soft', 'primary', 'accent', 'night'] as const
export type Tone = typeof TONES[number]

export const tone = z.enum(TONES)
  .describe('Background from the palette, with text that is readable on it. plain: the page itself. night: dark in light and dark mode')

export const SHAPES = ['theme', 'arch', 'circle', 'scallop'] as const
export type Shape = typeof SHAPES[number]

export const shape = z.enum(SHAPES)
  .describe('Outline of the pictures. theme: as round as the theme\'s radius. arch: a round top. scallop: a wavy circle')

export const mediaReference = (description: string) => storedReference('M', description).nullable().default(null)

export const LINK_PATTERN = /^(?:[PCT]-[1-9]\d{0,8}|\/(?![/\\])[^\s\\]*|https:\/\/(?![^/?#]*@)[^\s"<>\\]+)$/

export const link = z.string().max(500).regex(LINK_PATTERN, 'Use a reference such as C-3, P-12 or T-2, a path such as /products, or an https address')
  .refine(isPlainAddress, PLAIN_ADDRESS)
  .describe('Where it leads: a category (C-3), a product (P-12), a page of your own (T-2), a path in this shop without the language (/products, '
    + '/products?max=7000000 with the price in rials, /search, /order where customers follow their order) or an https address. A link to something hidden or deleted is not shown')

export const buttons = (most: number) => z.array(z.strictObject({
  label: translatedText(60).describe('Text on the button, per language'),
  link,
})).max(most).default([]).describe('The first one stands out')

/** Links of the header or footer, in their order. An own label is only needed when the target's name does not fit. */
export const links = (most: number) => z.array(z.strictObject({
  label: translatedText(60).default({}).describe('Per language. The name of the page, category or product when empty. Needed for a path or an https address'),
  link,
})).max(most).default([])

export const heading = translatedText(120).default({}).describe('Heading of the section, per language. Left out when empty')
export const body = translatedText(600).default({}).describe('A few sentences of plain text, per language')
