<script setup lang="ts">
import { moneyKept } from '~/forms/order'
import type { OrderState } from '~/forms/order'

/** Cancelling moves no money, and that has to be understood before it is done. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ order: OrderState & { number: string, fulfilment: string }, /** Somebody has looked for the transfer, and it is not there. */ nothingArrived?: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useLanguage()
const { rials } = useOrderText()
const operation = useOperation()
const { done } = useToast()
const { busy, problem, act } = useAction()

const restock = ref('yes')
const note = ref('')
const kept = computed(() => moneyKept(props.order))
const text = computed(() => {
  if (props.nothingArrived) return 'panel.orders.cancel.nothingArrived'
  if (props.order.paymentState === 'refunded') return 'panel.orders.cancel.refunded'
  return props.order.paymentState === 'pending' ? 'panel.orders.cancel.pending' : 'panel.orders.cancel.unpaid'
})
/** Goods that are only held go back by themselves. */
const isTaken = computed(() => props.order.stock === 'taken')

const save = () => act(async () => {
  await operation('orders.cancel', {
    order: props.order.number,
    restock: !isTaken.value || restock.value === 'yes',
    nothingArrived: props.nothingArrived || undefined,
    note: note.value.trim() || undefined,
  })
  done('panel.orders.cancel.done', { number: props.order.number })
  open.value = false
  emit('done')
})
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="t('panel.orders.cancel.title', { number: order.number })"
  >
    <p
      v-if="kept > 0"
      class="note note-warning"
    >
      {{ t('panel.orders.cancel.money', { amount: rials(kept) }) }}
    </p>
    <p v-else>
      {{ t(text) }}
    </p>
    <form
      class="stack"
      @submit.prevent="save"
    >
      <PanelChoice
        v-if="isTaken"
        v-model="restock"
        :label="t('panel.orders.cancel.restock')"
        :options="(['yes', 'no'] as const).map(value => ({ value, label: t(`panel.orders.cancel.restock.${value}`) }))"
      />
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.orders.note')"
        :hint="t('panel.orders.note.hint')"
      >
        <input
          v-bind="field"
          v-model="note"
          maxlength="1000"
        >
      </PanelField>
      <FormError :message="problem" />
      <div class="row">
        <button
          class="button button-danger"
          :disabled="busy"
        >
          {{ busy ? t('panel.saving') : t('panel.orders.cancel') }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          @click="open = false"
        >
          {{ t('panel.orders.cancel.not') }}
        </button>
      </div>
    </form>
  </PanelDialog>
</template>
