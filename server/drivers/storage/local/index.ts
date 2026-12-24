import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { defineDriver } from '../../define'

/** Files are served from the shop's own origin, so types a browser would run as a page are left out. */
const CONTENT_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

const KEY = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.[a-z0-9]+$/

/** File systems allow 255 bytes for a name; this leaves room for the suffix of an unfinished upload. */
const MAX_KEY_LENGTH = 200

function contentType(key: string): string {
  const type = CONTENT_TYPES[extname(key)]
  if (key.length > MAX_KEY_LENGTH || !KEY.test(key) || !type) throw new RangeError('Storage key is not valid or its file type is not allowed')
  return type
}

export const localStorage = defineDriver({
  kind: 'storage',
  id: 'local',
  name: { fa: 'دیسک سرور', en: 'Server disk' },
  capabilities: [],
  alwaysOn: true,
  settings: z.strictObject({}),
  create(_settings, { uploadsDir }) {
    // `KEY` has no dots outside the extension, so a key cannot leave the folder.
    const pathOf = (key: string) => join(uploadsDir, key)

    async function statFile(key: string) {
      const type = contentType(key)
      try {
        const { size } = await stat(pathOf(key))
        return { size, contentType: type }
      }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    }

    return {
      async put(key, data) {
        contentType(key)
        const path = pathOf(key)
        await mkdir(dirname(path), { recursive: true })
        // Readers never see half a file: write beside it, then rename.
        const temporary = `${path}.${randomUUID()}.tmp`
        try {
          await pipeline(Buffer.isBuffer(data) ? Readable.from([data]) : data, createWriteStream(temporary, { flags: 'wx' }))
          await rename(temporary, path)
        }
        catch (error) {
          await rm(temporary, { force: true })
          throw error
        }
      },
      async get(key, range) {
        const file = await statFile(key)
        return file && { ...file, stream: createReadStream(pathOf(key), range) }
      },
      stat: statFile,
      async delete(key) {
        contentType(key)
        await rm(pathOf(key), { force: true })
      },
      publicUrl: key => `/media/${key}`,
    }
  },
})

/**
 * Deletes what a crash left of uploads. Files from before `startedAt` cannot belong to this process, and a shop
 * runs as one process.
 */
export async function removeUnfinishedFiles(uploadsDir: string, startedAt: Date): Promise<number> {
  const entries = await readdir(uploadsDir, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  let removed = 0
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue
    const path = join(entry.parentPath, entry.name)
    const found = await stat(path).catch(() => null)
    if (!found || found.mtime >= startedAt) continue
    await rm(path, { force: true })
    removed++
  }
  return removed
}
