<script setup lang="ts">
import type { Attention } from '#shared/orders'
import { moneyKept, refundOf, warningOf } from '~/forms/order'
import type { OrderState, WarningAction } from '~/forms/order'

/** Something about an order that a person has to settle: what happened, where to look, and what can be done. */
const props = defineProps<{ attention: Attention, order: OrderState, provider: string, busy: boolean }>()
const emit = defineEmits<{ act: [action: WarningAction] }>()
const { t } = useLanguage()
const { rials } = useOrderText()
const can = useCan()
const id = useId()

const actions = computed(() => warningOf(props.attention, props.order).actions)
const values = computed(() => ({
  total: rials(props.order.total), kept: rials(moneyKept(props.order)), back: rials(refundOf(props.order)), provider: props.provider,
}))
/** What to look for differs by how the money would have come. */
const flow = computed(() => props.order.payment.flow === 'transfer' ? 'transfer' : 'online')
</script>

<template>
  <section
    class="card"
    :class="{ warning: attention !== 'late-payment' }"
    :aria-labelledby="id"
  >
    <h2
      :id="id"
      class="row"
    >
      <PanelIcon name="warning" /><span class="grow">{{ t(`panel.option.attention.${attention}`) }}</span>
    </h2>
    <p>{{ t(`panel.orders.warning.${attention}`, values) }}</p>
    <p v-if="attention !== 'late-payment'">
      <strong>{{ t('panel.orders.warning.check') }}</strong> {{ t(`panel.orders.warning.${attention}.${flow}`, values) }}
    </p>
    <div
      v-if="can('orders.write')"
      class="row actions"
    >
      <button
        v-for="(action, index) in actions"
        :key="action"
        class="button"
        :class="{ 'button-quiet': index > 0 }"
        type="button"
        :disabled="busy"
        @click="emit('act', action)"
      >
        {{ t(`panel.orders.warning.action.${action}`, values) }}
      </button>
    </div>
    <p v-else>
      {{ t('panel.orders.warning.notAllowed') }}
    </p>
    <slot />
  </section>
</template>

<style scoped>
.panel .warning { border: 2px solid var(--color-danger); background: var(--color-danger-soft); color: var(--color-on-danger-soft); }
.actions .button { flex: 1 1 14rem; }
</style>
