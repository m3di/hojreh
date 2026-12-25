import { OperationError } from '../errors'

export type MediaFormat
  = | { kind: 'image', type: 'jpeg' | 'png' | 'webp' | 'gif' | 'avif' }
    | { kind: 'video', type: 'mp4' | 'webm' }

/** How much of a file `detectFormat` needs to see. */
export const HEAD_BYTES = 512

const ACCEPTED = 'Send a JPEG, PNG, WebP, AVIF or GIF image, or an MP4 or WebM video'

const MP4_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4VH', 'MSNV', 'dash', 'f4v '])

const refuse = (what: string) => new OperationError('invalid_input', `${what} ${ACCEPTED}.`, { reason: 'unsupported_type' })

/** Finds out what a file is from its first bytes. File names and content types are claims, so they are not used. */
export function detectFormat(head: Buffer): MediaFormat {
  const text = (start: number, end: number) => head.toString('latin1', start, end)
  if (head.length === 0) throw refuse('The file is empty.')
  if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return { kind: 'image', type: 'jpeg' }
  if (text(0, 8) === '\x89PNG\r\n\x1A\n') return { kind: 'image', type: 'png' }
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return { kind: 'image', type: 'webp' }
  if (/^GIF8[79]a/.test(text(0, 6))) return { kind: 'image', type: 'gif' }
  if (head.readUIntBE(0, Math.min(4, head.length)) === 0x1A45DFA3) {
    if (text(4, 80).includes('webm')) return { kind: 'video', type: 'webm' }
    throw refuse('Matroska (MKV) videos do not play in browsers.')
  }
  if (text(4, 8) === 'ftyp') {
    const end = Math.min(head.readUInt32BE(0), head.length)
    const brands = [text(8, 12), ...text(16, end).match(/[\s\S]{4}/g) ?? []]
    if (brands.includes('avif')) return { kind: 'image', type: 'avif' }
    if (brands.some(brand => /^(?:hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand))) throw refuse('HEIC photos do not show in most browsers.')
    if (brands[0] === 'qt  ') throw refuse('QuickTime (MOV) videos do not play in every browser.')
    if (MP4_BRANDS.has(brands[0]!)) return { kind: 'video', type: 'mp4' }
  }
  if (/<svg|<\?xml|<!doctype/i.test(head.toString('utf8').replaceAll('\0', ''))) {
    throw refuse('SVG and other markup files can carry scripts, so they are refused.')
  }
  throw refuse('This file type is not supported.')
}
