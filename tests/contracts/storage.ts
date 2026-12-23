import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { expect, it } from 'vitest'
import type { StorageDriver } from '../../server/drivers/types'

/** What every storage driver must do. */
export function storageContract(make: () => StorageDriver) {
  const data = Buffer.from('0123456789')

  it('returns what was stored, from a buffer or a stream, whole or in part', async () => {
    const storage = make()
    await storage.put('products/a1.webp', data)
    await storage.put('clip.mp4', Readable.from([data.subarray(0, 5), data.subarray(5)]))
    const file = await storage.get('products/a1.webp')
    expect(file).toMatchObject({ contentType: 'image/webp', size: 10 })
    expect(await buffer(file!.stream)).toEqual(data)
    const part = await storage.get('clip.mp4', { start: 2, end: 4 })
    expect(part).toMatchObject({ contentType: 'video/mp4', size: 10 })
    expect((await buffer(part!.stream)).toString()).toBe('234')
    expect(await storage.stat('clip.mp4')).toEqual({ contentType: 'video/mp4', size: 10 })
    expect(storage.publicUrl('products/a1.webp')).toContain('products/a1.webp')
  })

  it('replaces and deletes, and treats a missing file as normal', async () => {
    const storage = make()
    await storage.put('b.png', data)
    await storage.put('b.png', Buffer.from('new'))
    expect((await storage.stat('b.png'))!.size).toBe(3)
    await storage.delete('b.png')
    await storage.delete('b.png')
    expect(await storage.get('b.png')).toBeNull()
    expect(await storage.stat('b.png')).toBeNull()
  })

  it.each(['../a.png', 'a/../../b.png', '/etc/a.png', 'a//b.png', '.env', 'page.html', 'image.svg', 'A.PNG', 'a.png\0', 'a', `${'a'.repeat(300)}.png`])(
    'refuses the key %j', async (key) => {
      const storage = make()
      await expect(storage.put(key, data)).rejects.toThrow()
      await expect(storage.get(key)).rejects.toThrow()
      await expect(storage.delete(key)).rejects.toThrow()
    })
}
