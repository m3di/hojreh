<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

/** What was bought and what it comes to. */
defineProps<{ order: Serialized<OperationOutput<'orders.get'>> }>()
const { t, pick, listed } = useLanguage()
const { rials, number } = useOrderText()
const optionsText = (options: Serialized<OperationOutput<'orders.get'>>['items'][number]['options']) => listed(options.map(({ label }) => pick(label)))
</script>

<template>
  <section class="card">
    <h2>{{ t('panel.orders.items') }}</h2>
    <ul class="list">
      <li
        v-for="item in order.items"
        :key="item.variant"
        class="item"
      >
        <strong class="quantity">{{ number(item.quantity) }}×</strong>
        <span class="item-text">
          <NuxtLink :to="`/panel/products/${item.product}`"><bdi>{{ pick(item.title) }}</bdi></NuxtLink>
          <small v-if="item.options.length || item.sku"><bdi>{{ [optionsText(item.options), item.sku].filter(Boolean).join(' · ') }}</bdi></small>
          <small v-if="item.quantity > 1">{{ t('panel.orders.each', { price: rials(item.unitPrice) }) }}</small>
        </span>
        <bdi>{{ rials(item.total) }}</bdi>
      </li>
    </ul>
    <dl class="sums">
      <div>
        <dt>{{ t('panel.orders.subtotal') }}</dt>
        <dd>{{ rials(order.subtotal) }}</dd>
      </div>
      <div v-if="order.discount">
        <dt>{{ t('panel.orders.discount', { code: order.discount.code }) }}</dt>
        <dd>{{ t('panel.orders.minus', { amount: rials(order.discount.amount) }) }}</dd>
      </div>
      <div>
        <dt>{{ pick(order.delivery.name) }}</dt>
        <dd>{{ order.delivery.collect ? t('panel.orders.collect') : order.delivery.price ? rials(order.delivery.price) : t('panel.orders.free') }}</dd>
      </div>
      <div class="total">
        <dt>{{ t('panel.orders.total') }}</dt>
        <dd>{{ rials(order.total) }}</dd>
      </div>
      <div v-if="order.refunded || order.paid > order.total">
        <dt>{{ t('panel.orders.paid') }}</dt>
        <dd>{{ rials(order.paid) }}</dd>
      </div>
      <div v-if="order.refunded">
        <dt>{{ t('panel.orders.refunded') }}</dt>
        <dd>{{ rials(order.refunded) }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.quantity { min-inline-size: 2.5ch; }
.sums { display: grid; gap: 0.5rem; margin: 0; }
.sums > div { display: flex; justify-content: space-between; gap: 1rem; }
dd { margin: 0; white-space: nowrap; }
dt { min-inline-size: 0; overflow-wrap: anywhere; }
.total { padding-block: 0.5rem; border-block: 1px solid var(--color-border); font-size: 1.125rem; font-weight: 600; }
</style>
