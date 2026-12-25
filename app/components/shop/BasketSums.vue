<script setup lang="ts">
import { checkoutPath } from '#shared/paths'
import type { Basket } from '~/composables/useBasket'

const props = defineProps<{ basket: Basket }>()
const { t, language, money } = useLanguage()
const { busy } = useBasket()
const prices = computed(() => props.basket.delivery.map(method => method.price).sort((a, b) => a.amount - b.amount))
/** Known here already when every way costs the same. Otherwise it depends on the address. */
const delivery = computed(() => {
  const [cheapest, ...others] = prices.value
  return cheapest && others.every(price => price.amount === cheapest.amount && !price.collect === !cheapest.collect) ? cheapest : null
})
const later = computed(() => {
  const [cheapest] = prices.value
  if (!cheapest || delivery.value) return null
  // Where the carrier collects some of them, the shop does not know the lowest price.
  const known = cheapest.amount && !prices.value.some(price => price.collect)
  return known ? t('shop.basket.delivery.fromLater', { price: money(cheapest) }) : t('shop.basket.delivery.later')
})
const total = computed(() => ({ ...props.basket.goods, amount: props.basket.goods.amount + (delivery.value?.amount ?? 0) }))
/** The way of delivery that becomes free with the least more. */
const nearly = computed(() => props.basket.delivery.filter(method => method.freeAfter).sort((a, b) => a.freeAfter!.amount - b.freeAfter!.amount)[0])
const ready = computed(() => props.basket.count > 0 && !props.basket.changed && !props.basket.minimum && props.basket.ordering.open && !busy.value)
</script>

<template>
  <div class="sums">
    <OrderSums
      :subtotal="basket.subtotal"
      :discount="basket.discount"
      :delivery="delivery"
      :later="later"
      :total="total"
      :stale="busy"
    />
    <p
      v-if="nearly && basket.count"
      class="hint"
    >
      {{ t('shop.basket.delivery.freeAfter', { amount: money(nearly.freeAfter!), name: nearly.name }) }}
    </p>
    <p
      v-if="!basket.ordering.open"
      class="stop"
      role="status"
    >
      {{ basket.ordering.message || t('shop.basket.paused') }}
    </p>
    <p
      v-else-if="basket.minimum && basket.count"
      class="stop"
      role="status"
    >
      {{ t('shop.basket.minimum', { amount: money(basket.minimum) }) }}
    </p>
    <NuxtLink
      v-if="ready"
      class="button go"
      :to="checkoutPath(language)"
    >{{ t('shop.basket.checkout') }}</NuxtLink>
    <button
      v-else
      class="button go"
      type="button"
      disabled
    >
      {{ t('shop.basket.checkout') }}
    </button>
  </div>
</template>

<style scoped>
.sums { display: grid; gap: 0.75rem; }
.hint { margin: 0; color: var(--color-success-text); font-size: 0.9rem; }
.stop { margin: 0; color: var(--color-sale-text); }
.go { inline-size: 100%; min-block-size: 48px; font-weight: 700; }
</style>
