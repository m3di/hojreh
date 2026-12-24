<script setup lang="ts">
import type { Problem } from '~/utils/failure'

/** Marks an order as sent, or corrects what was entered then. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ order: string, shipping: { carrier: string | null, trackingCode: string | null, trackingUrl: string | null }, isSent: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useLanguage()
const operation = useOperation()
const { done } = useToast()
const { busy, problem, act } = useAction()

const carrier = ref(props.shipping.carrier ?? '')
const code = ref(props.shipping.trackingCode ?? '')
const link = ref(props.shipping.trackingUrl ?? '')
const problems = ref<Record<string, Problem>>({})
/** Copied links often come without their beginning. */
const linkInput = () => {
  const text = link.value.trim()
  return !text || /^[a-z]+:/i.test(text) ? text : `https://${text}`
}

const save = () => act(async () => {
  problems.value = {}
  try {
    await operation('orders.ship', {
      order: props.order, carrier: carrier.value.trim() || undefined, trackingCode: code.value.trim() || undefined, trackingUrl: linkInput() || undefined,
    })
  }
  catch (error) {
    if (fieldProblems(error).trackingUrl) problems.value = { trackingUrl: { key: 'panel.orders.ship.link.wrong' } }
    if (Object.keys(problems.value).length) throw new FieldsNeedCare()
    throw error
  }
  done(props.isSent ? 'panel.orders.ship.corrected' : 'panel.orders.ship.done', { number: props.order })
  open.value = false
  emit('done')
})
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="t(isSent ? 'panel.orders.ship.correct' : 'panel.orders.ship.title')"
  >
    <p>{{ t('panel.orders.ship.text') }}</p>
    <form
      class="stack"
      novalidate
      @submit.prevent="save"
    >
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.orders.ship.code')"
      >
        <input
          v-bind="field"
          v-model="code"
          dir="ltr"
          maxlength="80"
          autocomplete="off"
        >
      </PanelField>
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.orders.ship.carrier')"
        :hint="t('panel.orders.ship.carrier.hint')"
      >
        <input
          v-bind="field"
          v-model="carrier"
          maxlength="80"
        >
      </PanelField>
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.orders.ship.link')"
        :hint="t('panel.orders.ship.link.hint')"
        :problem="problems.trackingUrl"
      >
        <input
          v-bind="field"
          v-model="link"
          type="url"
          dir="ltr"
          maxlength="500"
          autocomplete="off"
        >
      </PanelField>
      <FormError :message="problem" />
      <button
        class="button"
        :disabled="busy"
      >
        {{ busy ? t('panel.saving') : t(isSent ? 'panel.save' : 'panel.orders.step.ship') }}
      </button>
    </form>
  </PanelDialog>
</template>
