<script setup lang="ts">
import { isLanguage, LANGUAGES } from '#shared/languages'

/**
 * Links to the same page in the shop's other languages. A product's address in one language is also known in the
 * others, and leads on to the right one.
 */
const shop = useShop()
const route = useRoute()
const { t, language } = useLanguage()
const others = computed(() => shop.value.settings.languages.enabled.filter(code => code !== language.value))
/** The server takes the key of an order out of the address, but these links need it. */
const orderKey = useRequestEvent()?.context.orderKey
const pathIn = (code: string) => ({
  path: route.path.replace(/^\/([^/]+)/, (all, first) => isLanguage(first) ? `/${code}` : all), query: orderKey ? { ...route.query, key: orderKey } : route.query,
})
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
