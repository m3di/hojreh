<script setup lang="ts">
import estedad from '~/assets/fonts/estedad.woff2'
import mikhak from '~/assets/fonts/mikhak.woff2'

const FONT_FILES = { estedad, mikhak, system: null }

const shop = useShop()
const route = useRoute()
const { language, dir } = useLanguage()
const { mode } = useDisplayMode()
const bodyFont = computed(() => FONT_FILES[isPanelPath(route.path) ? 'estedad' : shop.value.style.fonts.body])

useHead({
  htmlAttrs: { 'lang': language, 'dir': dir, 'data-mode': mode },
  link: () => bodyFont.value ? [{ rel: 'preload', href: bodyFont.value, as: 'font', type: 'font/woff2', crossorigin: '' }] : [],
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
