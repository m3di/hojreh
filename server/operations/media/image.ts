import { OperationError } from '../errors'
import { loadSharp } from './sharp'
import { withImageSlot } from './slots'

/** A small file can unpack to an enormous picture. This is above what phones take, about 150 MB unpacked. */
const MAX_PIXELS = 50_000_000
const WIDTHS = [320, 640, 960, 1280, 1920]
const MAX_HEIGHT = 3840

export interface ImageVersion {
  data: Buffer
  width: number
  height: number
}

/**
 * Turns an uploaded image into WebP versions, smallest first, and a tiny placeholder. They are made from bare
 * pixels, so nothing else in the file survives: no location, camera, thumbnail or color profile.
 *
 * Only WebP: AVIF files are about a quarter smaller but take three times the processor time, and a bulk
 * import on a small server would feel it.
 *
 * `read` is called when it is this image's turn, so that files waiting in line take no memory.
 */
export async function processImage(read: () => Promise<Buffer>): Promise<{ versions: ImageVersion[], placeholder: string }> {
  const sharp = await loadSharp()
  return withImageSlot(async () => {
    const input = sharp(await read(), { limitInputPixels: MAX_PIXELS, failOn: 'error' })
    try {
      const { pages = 1 } = await input.metadata()
      if (pages > 1) throw refuse('Animated images are not supported. Send it as an MP4 or WebM video.')
      const { data, info } = await input.autoOrient()
        .resize({ width: WIDTHS.at(-1), height: MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
        .toColourspace('srgb').raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true })
      const pixels = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })

      const versions: ImageVersion[] = []
      // A version almost as wide as the largest one would save nothing.
      for (const width of [...WIDTHS.filter(width => width < info.width * 0.9), info.width]) {
        const made = await pixels().resize({ width }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
        versions.push({ data: made.data, width: made.info.width, height: made.info.height })
      }
      const tiny = await pixels().resize({ width: 16, height: 16, fit: 'inside' }).webp({ quality: 40 }).toBuffer()
      return { versions, placeholder: `data:image/webp;base64,${tiny.toString('base64')}` }
    }
    catch (error) {
      if (error instanceof OperationError) throw error
      if (/pixel limit/i.test((error as Error).message)) {
        throw refuse(`The image has more than ${MAX_PIXELS / 1_000_000} megapixels. Send a smaller one.`)
      }
      throw refuse('The image is damaged and cannot be read.')
    }
  })
}

const refuse = (message: string) => new OperationError('invalid_input', message, { reason: 'unreadable_image' })
