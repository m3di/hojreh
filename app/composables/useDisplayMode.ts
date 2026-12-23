const MODES = ['light', 'dark', 'system'] as const

export type DisplayMode = typeof MODES[number]

/**
 * Light, dark or the device's choice. The visitor's choice is a cookie so the server renders the right
 * mode at once; anything that caches pages must keep one copy per value of `hojreh-mode`.
 */
export function useDisplayMode() {
  const shop = useShop()
  const route = useRoute()
  const cookie = useCookie<string | null>('hojreh-mode', { maxAge: 31536000, sameSite: 'lax', default: () => null })
  // Shared state, because separate `useCookie` refs only catch up with each other a moment later.
  const chosen = useState<DisplayMode>('display-mode', () => MODES.find(mode => mode === cookie.value) ?? 'system')
  /** A shop that fixed its mode does not offer the choice; the panel always does. */
  const canChoose = computed(() => isPanelPath(route.path) || (shop.value?.style.mode ?? 'system') === 'system')

  return {
    modes: MODES,
    canChoose,
    mode: computed<DisplayMode>({
      get: () => canChoose.value ? chosen.value : shop.value.style.mode,
      set: (value) => {
        chosen.value = value
        cookie.value = value
      },
    }),
  }
}
