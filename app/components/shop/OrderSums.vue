<script setup lang="ts">
import type { Money } from '#shared/money'

/** What an order costs, line by line. `later` says when the price of the delivery will be known: until then `total` is without it. */
defineProps<{ subtotal: Money, discount?: { code: string, amount: Money } | null, delivery?: Money | null, later?: string | null, total?: Money | null, stale?: boolean }>()
const { t, money } = useLanguage()
</script>

<template>
  <dl :class="{ stale }">
    <div>
      <dt>{{ t('shop.basket.goods') }}</dt>
      <dd>{{ money(subtotal) }}</dd>
    </div>
    <div v-if="discount && discount.amount.amount > 0">
      <dt>{{ t('shop.basket.discount', { code: discount.code }) }}</dt>
      <dd class="off">
        <bdi>−{{ money(discount.amount) }}</bdi>
      </dd>
    </div>
    <div v-if="delivery">
      <dt>{{ t('shop.basket.delivery') }}</dt>
      <dd>{{ delivery.amount ? money(delivery) : t('shop.basket.delivery.free') }}</dd>
    </div>
    <div v-else-if="later">
      <dt>{{ t('shop.basket.delivery') }}</dt>
      <dd class="later">
        {{ later }}
      </dd>
    </div>
    <div
      v-if="total"
      class="total"
    >
      <dt>{{ t(later && !delivery ? 'shop.basket.totalBefore' : 'shop.basket.total') }}</dt>
      <dd>{{ money(total) }}</dd>
    </div>
  </dl>
</template>

<style scoped>
dl { display: grid; gap: 0.35rem; margin: 0; transition: opacity 150ms; }
.stale { opacity: 0.45; }
dl > :deep(div) { display: flex; justify-content: space-between; gap: 1rem; }
dl :deep(dt) { color: var(--color-text-muted); }
dl :deep(dd) { margin: 0; font-weight: 600; text-align: end; }
.later { color: var(--color-text-muted); font-weight: 400; }
.off { color: var(--color-sale-text); }
dl > .total { margin-block-start: 0.25rem; padding-block-start: 0.6rem; border-block-start: 1px solid var(--color-border); font-size: 1.1rem; }
dl > .total dt { color: var(--color-text); font-weight: 700; }
</style>
