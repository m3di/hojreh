<script setup lang="ts">
import { orderPath, productsPath } from '#shared/paths'

const { t, language } = useLanguage()
const { load } = useStorefront()
const { basket, pieces } = useBasket()
const { data, error } = await useAsyncData('basket-page', () => load<Basket>('basket'))
if (error.value || !data.value) showFailure(error.value)
basket.value = data.value!
/** An order that was placed without an answer: the basket is empty then, and it would be ordered again. */
const kept = useKeptOrder()
const placed = ref<{ number: string, key: string } | null>(null)
onMounted(async () => {
  pieces.value = basket.value!.count
  placed.value = await kept.find().catch(() => null)
})
usePageHead(() => ({ title: t('shop.basket'), noindex: true }))
</script>

<template>
  <div class="wrap page">
    <h1>{{ t('shop.basket') }}</h1>
    <p role="status">
      <template v-if="placed">
        {{ t('shop.basket.placed') }}
        <NuxtLink
          :to="orderPath(language, placed.number, placed.key)"
          @click="kept.forget()"
        >{{ t('shop.order', { number: placed.number }) }}</NuxtLink>
      </template>
    </p>
    <div
      v-if="basket?.lines.length"
      class="parts"
    >
      <BasketLines :basket="basket" />
      <div class="side">
        <DiscountForm :basket="basket" />
        <BasketSums :basket="basket" />
      </div>
    </div>
    <div v-else>
      <p>{{ t('shop.basket.empty') }}</p>
      <NuxtLink
        class="button"
        :to="productsPath(language)"
      >{{ t('shop.basket.shop') }}</NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.page { padding-block-start: calc(var(--space) * 1.5); }
.parts { display: grid; gap: calc(var(--space) * 1.5) clamp(1.5rem, 5vw, 4rem); }
.side { display: grid; align-content: start; gap: 1.25rem; }
@media (min-width: 60rem) {
  .parts { grid-template-columns: minmax(0, 1.6fr) minmax(18rem, 1fr); }
  .side { position: sticky; inset-block-start: 6rem; align-self: start; padding: 1.25rem; border: 1px solid var(--color-border); border-radius: var(--radius); }
}
</style>
