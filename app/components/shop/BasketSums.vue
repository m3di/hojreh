<script setup lang="ts">
import { checkoutPath } from '#shared/paths'
import type { Basket } from '~/composables/useBasket'

const props = defineProps<{ basket: Basket }>()
const { t, language, money } = useLanguage()
const { busy } = useBasket()
const deliveryText = useDeliveryText()
const prices = computed(() => props.basket.delivery.map(method => method.price).sort((a, b) => a.amount - b.amount))
/** Some prices are the shop's and some the carrier's, so there is no lowest one to name. */
const mixed = computed(() => prices.value.some(price => price.collect) && !prices.value.every(price => price.collect))
/** The way of delivery that becomes free with the least more. */
const nearly = computed(() => props.basket.delivery.filter(method => method.freeAfter).sort((a, b) => a.freeAfter!.amount - b.freeAfter!.amount)[0])
const ready = computed(() => props.basket.count > 0 && !props.basket.changed && !props.basket.minimum && props.basket.ordering.open && !busy.value)
</script>

<template>
  <div class="sums">
    <OrderSums
      :subtotal="basket.subtotal"
      :discount="basket.discount"
      :stale="busy"
    >
      <div v-if="prices.length && !mixed">
        <dt>{{ t('shop.basket.delivery') }}</dt>
        <dd>
          <template v-if="!prices[0]!.amount">
            {{ deliveryText(prices[0]!) }}
          </template>
          <template v-else-if="prices.length > 1">
            {{ t('shop.basket.delivery.from', { price: money(prices[0]!) }) }}
          </template>
          <template v-else>
            {{ money(prices[0]!) }}
          </template>
        </dd>
      </div>
    </OrderSums>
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
