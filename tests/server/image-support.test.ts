import { expect, it, vi } from 'vitest'

vi.mock('sharp', () => ({ get default() { throw new Error('Unsupported CPU: Prebuilt binaries for linux-x64 require v2 microarchitecture\nmore') } }))

it('explains at start why images cannot be processed', async () => {
  const { requireImageSupport } = await import('../../server/operations/media/sharp')
  await expect(requireImageSupport()).rejects.toThrow(/x86-64-v2 .*docs\/deployment\.md.*microarchitecture$/)
})
