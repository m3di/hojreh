<script setup lang="ts">
/** How many there are, how many of them are kept for orders, and so how many can be sold. */
const props = defineProps<{ stock: number, held: number, lowAt?: number }>()
const { t, language } = useLanguage()
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
const free = computed(() => Math.max(0, props.stock - props.held))
const tone = computed(() => free.value === 0 ? 'badge-bad' : free.value <= (props.lowAt ?? 3) ? 'badge-brand' : '')
</script>

<template>
  <span class="state">
    <span
      class="badge"
      :class="tone"
    >{{ t(held ? 'panel.stock.free' : 'panel.stock.now', { count: number(held ? free : stock) }) }}</span>
    <small
      v-if="held"
      class="muted"
    >{{ t('panel.stock.parts', { stock: number(stock), held: number(held) }) }}</small>
  </span>
</template>

<style scoped>
.state { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; }
</style>
