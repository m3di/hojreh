import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

export const uploadsDir = mkdtempSync(join(tmpdir(), 'hojreh-uploads-'))
afterAll(() => rmSync(uploadsDir, { recursive: true, force: true }))

/**
 * Stands in for the running server where operations store files. In a test file:
 * `vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)`
 */
export const runtime = { getConfig: () => ({ url: 'https://shop.example', uploadsDir }) }

export function storedFiles(): string[] {
  return readdirSync(uploadsDir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name).sort()
}
