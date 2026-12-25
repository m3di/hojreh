<script setup lang="ts">
import { QUIET_ATTENTION } from '#shared/orders'
import type { Attention, FulfilmentState, PaymentState } from '#shared/orders'

/** An order in a list. */
defineProps<{ order: {
  number: string
  placedAt: string
  paymentState: PaymentState
  fulfilment: FulfilmentState
  total: number
  attention: Attention[]
  test: boolean
  transferSent: boolean
  pieces?: number
} }>()
const { t, date } = useLanguage()
const { stateOf, rials } = useOrderText()
</script>

<template>
  <NuxtLink
    :to="`/panel/orders/${order.number}`"
    class="item"
  >
    <span class="item-text">
      <span class="row line">
        <strong><bdi>{{ rials(order.total) }}</bdi></strong>
        <template v-if="order.pieces"> · {{ t('panel.orders.pieces', { count: order.pieces }) }}</template>
      </span>
      <small><bdi>{{ order.number }}</bdi> · {{ date(order.placedAt, { time: true }) }}</small>
      <span class="row line badges">
        <span
          v-if="order.test"
          class="badge test"
        >{{ t('panel.orders.test') }}</span>
        <span
          class="badge"
          :class="stateOf(order).tone"
        >{{ stateOf(order).text }}</span>
        <span
          v-if="order.paymentState === 'on-delivery'"
          class="badge"
        >{{ t('panel.option.paymentState.on-delivery') }}</span>
        <span
          v-for="mark in order.attention"
          :key="mark"
          class="badge"
          :class="{ 'badge-bad': !QUIET_ATTENTION.includes(mark) }"
        >{{ t(`panel.option.attention.${mark}`) }}</span>
      </span>
    </span>
    <PanelIcon name="next" />
  </NuxtLink>
</template>

<style scoped>
.panel .line { gap: 0.25rem 0.5rem; }
.badges { margin-block-start: 0.25rem; }
.panel .test { border: 1px dashed currentcolor; }
</style>
