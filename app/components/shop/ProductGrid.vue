<script setup lang="ts">
import type { ProductCard } from '~~/server/operations/catalog/listing'

const props = withDefaults(defineProps<{
  products: ProductCard[]
  layout?: 'grid' | 'scroll' | 'list'
  /** How many photos load at once because they are visible first. */
  eager?: number
}>(), { layout: 'grid', eager: 0 })

const columns = computed(() => ({ compact: 5, regular: 4, spacious: 3 })[useShop().value.style.density])
const sizes = computed(() => ({
  grid: `(min-width: 64rem) ${Math.round(75 / columns.value)}rem, (min-width: 48rem) 33vw, 50vw`,
  scroll: '(min-width: 48rem) 15rem, 11rem',
  list: '(min-width: 48rem) 15rem, 30vw',
})[props.layout])
</script>

<template>
  <ul
    class="products plain-list"
    :class="{ scroller: layout === 'scroll' }"
    :data-layout="layout"
  >
    <li
      v-for="(product, index) in products"
      :key="product.ref"
    >
      <ProductCard
        :product="product"
        :sizes="sizes"
        :eager="index < eager"
        :layout="layout === 'list' ? 'row' : 'card'"
      />
    </li>
  </ul>
</template>

<style scoped>
.products[data-layout='grid'] { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: calc(var(--space) * 1.75) calc(var(--space) * 0.9); }
@media (min-width: 48rem) { .products[data-layout='grid'] { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: calc(var(--space) * 2) calc(var(--space) * 1.25); } }
@media (min-width: 64rem) { .products[data-layout='grid'] { grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); } }
.products[data-layout='list'] { display: grid; gap: calc(var(--space) * 1.25); }
@media (min-width: 64rem) { .products[data-layout='list'] { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* Room for shadows and focus rings, which a scrolling box would cut off. */
.products[data-layout='scroll'] { margin: -0.5rem; padding: 0.5rem 0.5rem 1rem; scroll-padding-inline: 0.5rem; }
.products[data-layout='scroll'] > li { inline-size: clamp(11rem, 20vw, 15rem); }
</style>
