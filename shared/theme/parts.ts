import { z } from 'zod'
import { isPlainAddress, PLAIN_ADDRESS } from '../links'
import { storedReference } from '../references'
import { translatedText } from '../translated'

/** Six digits only, so that no other CSS can get in. */
export const hexColor = z.string()
  .regex(/^#[0-9a-f]{6}$/i, 'Use a six-digit hex color such as #1a6b5c')
  .transform(value => value.toLowerCase())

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

export const BADGE_ICONS = ['delivery', 'packaging', 'return', 'secure', 'payment', 'support', 'original', 'quality', 'gift', 'handmade', 'location', 'time'] as const
export type BadgeIcon = typeof BADGE_ICONS[number]

/** Titles that open to show a text. */
export const folds = (most: number) => z.array(z.strictObject({
  title: translatedText(160).default({}).describe('Per language'),
  body: translatedText(3000).default({}).describe('Plain text, per language. A blank line starts a new paragraph'),
})).max(most).default([])

/** `&amp;` is what copying from HTML leaves of `&`. */
const outsideAddress = z.string().trim().max(500)
  .regex(/^https:\/\/[^\s"'<>\\@]+$/, 'Use only the https address, without quotes or HTML around it')
  .transform(value => value.replaceAll('&amp;', '&'))
  .refine(isPlainAddress, PLAIN_ADDRESS)

/** A seal such as eNAMAD's. Its code is taken apart into addresses: HTML and scripts are never stored or shown. */
export const seals = z.array(z.strictObject({
  name: translatedText(80).default({}).describe('Such as { "en": "eNAMAD trust seal" }, per language, for people who cannot see it'),
  link: outsideAddress.describe('The href in the code of the seal, such as https://trustseal.enamad.ir/?id=1&Code=x'),
  imageAddress: outsideAddress.nullable().default(null).describe('The src of the image in that code. eNAMAD wants its own image, such as https://trustseal.enamad.ir/logo.aspx?id=1&Code=x'),
  image: mediaReference('An uploaded picture instead, for a seal that has no image address'),
})).max(4).default([]).describe('Trust seals in the footer. One without any picture shows its name. A seal that only comes as a script cannot be used')
