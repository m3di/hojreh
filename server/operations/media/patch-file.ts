import type { FileHandle } from 'node:fs/promises'

/** The file is cut off, or its numbers contradict each other. */
export class DamagedFile extends Error {}

/** The result, or null when the file turns out to be damaged. Reading past a buffer's end is a sign of that too. */
export async function unlessDamaged<Result>(work: () => Promise<Result>): Promise<Result | null> {
  try {
    return await work()
  }
  catch (error) {
    if (error instanceof DamagedFile || error instanceof RangeError) return null
    throw error
  }
}

export async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position)
  if (bytesRead < length) throw new DamagedFile()
  return buffer
}

const ZEROS = Buffer.alloc(64 * 1024)

export async function zeroAt(file: FileHandle, position: number, length: number): Promise<void> {
  for (let done = 0; done < length; done += ZEROS.length) {
    await file.write(ZEROS, 0, Math.min(ZEROS.length, length - done), position + done)
  }
}
