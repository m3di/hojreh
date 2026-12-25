export interface RateLimiter {
  /** Counts one attempt. Returns 0 when allowed, or the seconds to wait. */
  hit(key: string): number
  /** Takes back one attempt that was not carried out. */
  forgive(key: string): void
  /** Forgets a key, for example after a successful login. */
  reset(key: string): void
}

/** Fixed windows in memory: Hojreh runs as one process. A restart clears the counts. */
export function createRateLimiter(options: { limit: number, windowMs: number, now?: () => number }): RateLimiter {
  const now = options.now ?? Date.now
  const windows = new Map<string, { count: number, endsAt: number }>()
  const MAX_KEYS = 10_000

  return {
    hit(key) {
      const time = now()
      let window = windows.get(key)
      if (!window || window.endsAt <= time) {
        if (windows.size >= MAX_KEYS) {
          for (const [other, { endsAt }] of windows) {
            if (endsAt <= time) windows.delete(other)
          }
          // Still full: someone is using many keys. Drop the oldest rather than grow without end.
          if (windows.size >= MAX_KEYS) windows.delete(windows.keys().next().value!)
        }
        window = { count: 0, endsAt: time + options.windowMs }
        windows.delete(key)
        windows.set(key, window)
      }
      if (window.count >= options.limit) return Math.ceil((window.endsAt - time) / 1000)
      window.count++
      return 0
    },
    forgive(key) {
      const window = windows.get(key)
      if (window && window.count > 0) window.count--
    },
    reset: key => void windows.delete(key),
  }
}
