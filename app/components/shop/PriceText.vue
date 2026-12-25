<script setup lang="ts">
import type { Money } from '#shared/money'

/** The price of a product or variant, with the old one when it is reduced. */
defineProps<{ from: Money, to?: Money, before?: Money | null }>()
const { t, money } = useLanguage()
</script>

<template>
  <span class="price">
    <span
      v-if="before"
      class="before"
    ><span class="visually-hidden">{{ `${t('shop.price.before')} ` }}</span><s><bdi>{{ money(before) }}</bdi></s></span>
    <span
      class="now"
      :class="{ reduced: before }"
    >
      <template v-if="to && to.amount !== from.amount">{{ `${t('shop.price.from')} ` }}</template><bdi>{{ money(from) }}</bdi>
    </span>
  </span>
</template>

<style scoped>
.price { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 0.5rem; }
.before { color: var(--color-text-muted); font-size: 0.875em; }
.now { font-weight: 700; }
.reduced { color: var(--color-sale-text); }
</style>
