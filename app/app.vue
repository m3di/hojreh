<script setup lang="ts">
import latin from '~/assets/fonts/estedad-latin.woff2'
import estedad from '~/assets/fonts/estedad.woff2'
import mikhak from '~/assets/fonts/mikhak.woff2'

const FONT_FILES = { estedad, mikhak, system: null }

const shop = useShop()
const route = useRoute()
const { language, dir } = useLanguage()
const { mode } = useDisplayMode()
/** The files that the first view needs: a font in the other script is loaded only if a text uses it. */
const fonts = computed(() => {
  const { body, heading } = isPanelPath(route.path) ? { body: 'estedad', heading: 'estedad' } as const : shop.value.style.fonts
  const files = [body, heading].map(font => font === 'estedad' && language.value !== 'fa' ? latin : FONT_FILES[font])
  return [...new Set(files)].filter(file => file !== null)
})

useHead({
  htmlAttrs: { 'lang': language, 'dir': dir, 'data-mode': mode },
  link: () => fonts.value.map(href => ({ rel: 'preload' as const, href, as: 'font' as const, type: 'font/woff2' as const, crossorigin: '' as const })),
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
