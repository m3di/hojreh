<script setup lang="ts">
import { moneyKept, refundOf } from '~/forms/order'
import type { OrderState } from '~/forms/order'
import type { Problem } from '~/utils/failure'

/** Writes down money that somebody has already sent back. The shop itself sends none. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ order: OrderState & { number: string } }>()
const emit = defineEmits<{ done: [], changed: [] }>()
const { t } = useLanguage()
const { rials } = useOrderText()
const operation = useOperation()
const { done } = useToast()
const { busy, problem, act } = useAction()

const amount = ref<number | null>(refundOf(props.order))
const reference = ref('')
const note = ref('')
const isSent = ref(false)
const problems = ref<Record<string, Problem>>({})
const kept = computed(() => moneyKept(props.order))
const isAmount = computed(() => amount.value !== null && !Number.isNaN(amount.value) && amount.value > 0)

const save = () => act(async () => {
  problems.value = !isAmount.value
    ? { amount: { key: 'errors.issue.not_amount' } }
    : amount.value! > kept.value ? { amount: { key: 'panel.orders.refund.tooMuch', values: { amount: rials(kept.value) } } } : {}
  if (Object.keys(problems.value).length) {
    await showFirstProblem()
    throw new FieldsNeedCare()
  }
  try {
    await operation('orders.record-refund', {
      order: props.order.number, amount: amount.value!, refundedBefore: props.order.refunded, reference: reference.value.trim() || undefined, note: note.value.trim() || undefined,
    })
  }
  catch (error) {
    // Somebody else recorded one meanwhile: the numbers here follow.
    if (apiFailure(error).details?.reason === 'refund_changed') emit('changed')
    throw error
  }
  done('panel.orders.refund.done', { amount: rials(amount.value!) })
  open.value = false
  emit('done')
})
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="t('panel.orders.refund.title')"
  >
    <p class="note note-warning">
      {{ t('panel.orders.refund.text') }}
    </p>
    <p>{{ t('panel.orders.refund.kept', { amount: rials(kept) }) }}</p>
    <form
      class="stack"
      novalidate
      @submit.prevent="save"
    >
      <PanelField
        v-slot="{ field }"
        :label="t('panel.orders.refund.amount')"
        :problem="problems.amount"
      >
        <PanelMoneyInput
          v-model="amount"
          v-bind="field"
        />
      </PanelField>
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.orders.refund.reference')"
        :hint="t('panel.orders.refund.reference.hint')"
      >
        <input
          v-bind="field"
          v-model="reference"
          dir="ltr"
          maxlength="80"
          autocomplete="off"
        >
      </PanelField>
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
      <label class="check">
        <input
          v-model="isSent"
          type="checkbox"
        >
        {{ t('panel.orders.refund.sent') }}
      </label>
      <FormError :message="problem" />
      <button
        class="button"
        :disabled="busy || !isSent"
      >
        {{ busy ? t('panel.saving') : isAmount ? t('panel.orders.refund.save', { amount: rials(amount!) }) : t('panel.orders.refund.title') }}
      </button>
    </form>
  </PanelDialog>
</template>
