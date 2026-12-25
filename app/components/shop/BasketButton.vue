<script setup lang="ts">
import { basketPath } from '#shared/paths'

/** Leads to the basket's page, or opens it at the side when the theme says so. Works before the scripts are there. */
defineProps<{ labelled?: boolean }>()
const shop = useShop()
const route = useRoute()
const { t, language } = useLanguage()
const { pieces, open, readCount } = useBasket()
onMounted(readCount)

const inPlace = computed(() => shop.value.variants.basket === 'drawer' && !['lang-basket', 'lang-checkout'].includes(String(route.name)))
function press(event: MouseEvent) {
  if (!inPlace.value || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  open.value = true
}
</script>

<template>
  <NuxtLink
    :class="labelled ? 'tab' : 'icon-button'"
    :to="basketPath(language)"
    :aria-label="pieces ? t('shop.basket.count', { count: pieces }) : t('shop.basket')"
    @click.capture="press"
  >
    <span class="with-count">
      <ShopIcon name="bag" />
      <span
        v-if="pieces"
        class="count"
        aria-hidden="true"
      >{{ t('shop.number', { count: Math.min(pieces, 99) }) }}</span>
    </span>
    <template v-if="labelled">{{ t('shop.basket') }}</template>
  </NuxtLink>
</template>

<style scoped>
.with-count { position: relative; display: grid; }
.count { position: absolute; inset-block-start: -0.55rem; inset-inline-end: -0.6rem; min-inline-size: 1.25rem; padding-inline: 0.25rem; border-radius: 1rem; background: var(--color-primary); color: var(--color-on-primary); font-size: 0.75rem; font-weight: 700; line-height: 1.25rem; text-align: center; }
</style>
