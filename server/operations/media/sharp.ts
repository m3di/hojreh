import type Sharp from 'sharp'

let loaded: Promise<typeof Sharp> | undefined

/**
 * The image library. It is loaded on first use and not at the top of a file, because its native part refuses to
 * load on some machines, and `requireImageSupport` can explain that better than a failed import.
 */
export function loadSharp(): Promise<typeof Sharp> {
  return loaded ??= import('sharp').then(({ default: sharp }) => {
    // Decoders for the types that `detectFormat` accepts. Everything else in libvips stays closed.
    sharp.block({ operation: ['VipsForeignLoad'] })
    sharp.unblock({ operation: ['Jpeg', 'Png', 'Webp', 'Heif', 'Nsgif'].map(name => `VipsForeignLoad${name}Buffer`) })
    // It would keep unpacked images for repeated work, which never happens here.
    sharp.cache(false)
    return sharp
  })
}

/** Called at start: makes one small image, so that a shop does not find out at its first upload that it cannot. */
export async function requireImageSupport(): Promise<void> {
  try {
    const sharp = await loadSharp()
    await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).webp().toBuffer()
  }
  catch (error) {
    throw new Error('The image library (sharp) does not work on this machine. On Intel and AMD it needs a processor with '
      + 'x86-64-v2 (SSE4.2); some virtual servers hide it until their CPU type is set to "host". Otherwise the image was '
      + `built for another architecture. See docs/deployment.md. Cause: ${(error as Error).message.split('\n')[0]}`, { cause: error })
  }
}
