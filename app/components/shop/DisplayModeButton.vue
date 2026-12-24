<script setup lang="ts">
/** Switches between light and dark. CSS picks the drawing, because only the browser knows what the device prefers. */
const { t } = useLanguage()
const { mode } = useDisplayMode()

function toggle() {
  const dark = mode.value === 'dark' || (mode.value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  mode.value = dark ? 'light' : 'dark'
}
</script>

<template>
  <button
    class="icon-button"
    type="button"
    :aria-label="t('shop.mode.switch')"
    @click="toggle"
  >
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        class="moon"
        d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10Z"
      />
      <path
        class="sun"
        d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 3v1.500M12 19.500V21M3 12h1.500M19.500 12H21M5.600 5.600l1.100 1.100M17.300 17.300l1.100 1.100M5.600 18.400l1.100-1.100M17.300 6.700l1.100-1.100"
      />
    </svg>
  </button>
</template>

<style scoped>
svg { inline-size: 1.5rem; block-size: 1.5rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.sun { display: none; }
:root[data-mode='dark'] .sun { display: inline; }
:root[data-mode='dark'] .moon { display: none; }
@media (prefers-color-scheme: dark) {
  :root[data-mode='system'] .sun { display: inline; }
  :root[data-mode='system'] .moon { display: none; }
}
</style>
