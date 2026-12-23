<script setup lang="ts">
import { isLanguage, LANGUAGES } from '#shared/languages'

/** Links to the same page in the shop's other languages. */
const shop = useShop()
const route = useRoute()
const { t, language } = useLanguage()
const others = computed(() => shop.value.settings.languages.enabled.filter(code => code !== language.value))
const pathIn = (code: string) => route.path.replace(/^\/([^/]+)/, (all, first) => isLanguage(first) ? `/${code}` : all)
</script>

<template>
  <nav
    v-if="others.length"
    :aria-label="t('shop.language')"
  >
    <NuxtLink
      v-for="code in others"
      :key="code"
      :to="pathIn(code)"
      :lang="code"
      :hreflang="code"
    >{{ LANGUAGES[code].name }}</NuxtLink>
  </nav>
</template>
