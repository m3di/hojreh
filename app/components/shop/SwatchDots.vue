<script setup lang="ts">
import type { ProductCard } from '~~/server/operations/catalog/listing'

/** The colors a product comes in, only to see. They are chosen on its page. */
const props = defineProps<{ swatches: ProductCard['swatches'] }>()
const { t } = useLanguage()
const shown = computed(() => props.swatches.slice(0, 5))
</script>

<template>
  <span
    v-if="swatches.length > 1"
    class="dots"
    role="img"
    :aria-label="t('shop.product.colors', { count: swatches.length })"
  >
    <span
      v-for="swatch in shown"
      :key="`${swatch.option}-${swatch.key}`"
      class="dot"
      :style="{ background: swatch.color }"
    />
    <span v-if="swatches.length > shown.length">+</span>
  </span>
</template>

<style scoped>
.dots { display: flex; align-items: center; gap: 0.3rem; min-block-size: 1rem; }
.dot { inline-size: 0.9rem; block-size: 0.9rem; border: 1px solid var(--color-border-control); border-radius: 50%; }
</style>
