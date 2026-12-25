import type { MediaItem } from './useUploads'

/** Media by reference, for showing what a form refers to. Each is loaded once; `null` stands for one that is gone. */
export function useMediaItems() {
  const known = useState<Record<string, MediaItem | null>>('media-items', () => ({}))
  const operation = useOperation()
  const loading = new Set<string>()

  function remember(items: MediaItem[]) {
    known.value = { ...known.value, ...Object.fromEntries(items.map(item => [item.ref, item])) }
  }
  async function need(refs: (string | null | undefined)[]) {
    const missing = [...new Set(refs)].filter(ref => ref && !(ref in known.value) && !loading.has(ref)) as string[]
    missing.forEach(ref => loading.add(ref))
    await Promise.all(missing.map(async (ref) => {
      try {
        remember([await operation('media.get', { media: ref })])
      }
      catch (error) {
        if (apiFailure(error).code === 'not_found') known.value = { ...known.value, [ref]: null }
      }
      finally {
        loading.delete(ref)
      }
    }))
  }
  return { known, remember, need }
}
