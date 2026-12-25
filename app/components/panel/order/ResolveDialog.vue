<script setup lang="ts">
import type { Attention } from '#shared/orders'
import { moneyKept, warningOf } from '~/forms/order'
import type { OrderState, Resolution } from '~/forms/order'
import type { Problem } from '~/utils/failure'

/** Closes a warning by hand: a person states what they found out. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ order: OrderState & { number: string }, attention: Attention }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useLanguage()
const { rials } = useOrderText()
const operation = useOperation()
const { done } = useToast()
const { busy, problem, act } = useAction()
const name = useId()

const resolutions = computed(() => warningOf(props.attention, props.order).resolutions)
/** With several outcomes none is chosen before: this is a statement about money. */
const chosen = ref<Resolution | null>(resolutions.value.length === 1 ? resolutions.value[0]! : null)
const note = ref('')
const problems = ref<Record<string, Problem>>({})
const needsNote = computed(() => chosen.value === 'agreed-with-customer')

const save = () => act(async () => {
  problems.value = needsNote.value && !note.value.trim() ? { note: { key: 'errors.fault.required' } } : {}
  if (problems.value.note) {
    await showFirstProblem()
    throw new FieldsNeedCare()
  }
  await operation('orders.clear-attention', { order: props.order.number, attention: props.attention, resolution: chosen.value!, note: note.value.trim() || undefined })
  done('panel.orders.resolve.done')
  open.value = false
  emit('done')
})
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="t('panel.orders.resolve.title')"
  >
    <p>{{ t(`panel.option.attention.${attention}`) }}</p>
    <form
      class="stack"
      novalidate
      @submit.prevent="save"
    >
      <fieldset
        v-if="resolutions.length > 1"
        class="outcomes"
      >
        <legend class="field-label">
          {{ t('panel.orders.resolve.what') }}
        </legend>
        <label
          v-for="value in resolutions"
          :key="value"
          class="check"
        >
          <input
            v-model="chosen"
            type="radio"
            :name="name"
            :value="value"
          >
          <span>{{ t(`panel.orders.resolve.${value}`) }}</span>
        </label>
      </fieldset>
      <p v-else>
        {{ t('panel.orders.resolve.agreed-with-customer') }}
      </p>
      <PanelField
        v-slot="{ field }"
        :optional="!needsNote"
        :label="t(needsNote ? 'panel.orders.resolve.agreement' : 'panel.orders.note')"
        :hint="t(needsNote ? 'panel.orders.resolve.agreement.hint' : 'panel.orders.note.hint')"
        :problem="problems.note"
      >
        <textarea
          v-bind="field"
          v-model="note"
          maxlength="1000"
        />
      </PanelField>
      <p class="note">
        {{ moneyKept(order) > 0 ? t('panel.orders.resolve.text.kept', { amount: rials(moneyKept(order)) }) : t('panel.orders.resolve.text') }}
      </p>
      <FormError :message="problem" />
      <button
        class="button button-danger"
        :disabled="busy || !chosen"
      >
        {{ busy ? t('panel.saving') : t('panel.orders.resolve.save') }}
      </button>
    </form>
  </PanelDialog>
</template>

<style scoped>
.outcomes { display: grid; gap: 0.25rem; margin: 0; padding: 0; border: 0; }
.panel .check { padding-block: 0.25rem; }
</style>
