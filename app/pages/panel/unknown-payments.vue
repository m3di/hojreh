<script setup lang="ts">
/** Payments at the provider that belong to no order here. */
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date, pick } = useLanguage()
const { rials } = useOrderText()
const operation = useOperation()
const can = useCan()
const { done } = useToast()
const countAgain = useCountOrders()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.unknown.title') })
const { data, error, refresh } = await useAsyncData('panel-unknown-payments', () => operation('payments.list-unknown', {}), { deep: false })

const closing = ref<number | null>(null)
const isOpen = computed({ get: () => closing.value !== null, set: value => void (value || (closing.value = null)) })
const chosen = computed(() => data.value?.payments.find(item => item.id === closing.value))
const note = ref('')
watch(closing, () => {
  note.value = ''
  problem.value = null
  operation.forget()
})
const close = () => act(async () => {
  try {
    await operation('payments.close-unknown', { id: closing.value!, note: note.value.trim() })
    done('panel.unknown.closed')
    closing.value = null
  }
  finally {
    await Promise.all([refresh(), countAgain()])
  }
})
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.unknown.title')"
      :back="{ to: '/panel/orders', label: t('panel.orders.title') }"
      :text="t('panel.unknown.intro')"
    />
    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <p
      v-else-if="!data.payments.length"
      class="card"
    >
      {{ t('panel.unknown.none') }}
    </p>
    <template v-else>
      <section class="card">
        <h2>{{ t('panel.unknown.todo') }}</h2>
        <ol>
          <li>{{ t('panel.unknown.todo.find') }}</li>
          <li>{{ t('panel.unknown.todo.decide') }}</li>
          <li>{{ t('panel.unknown.todo.close') }}</li>
        </ol>
      </section>
      <article
        v-for="item in data.payments"
        :key="item.id"
        class="card payment"
      >
        <h2 class="row">
          <PanelIcon name="warning" /><span>{{ item.amount === null ? t('panel.unknown.amount.none') : rials(item.amount) }}</span>
        </h2>
        <p>{{ t('panel.unknown.seen', { provider: pick(item.name), date: date(item.firstSeenAt, { time: true }) }) }}</p>
        <p v-if="item.site">
          {{ t('panel.unknown.site') }} <bdi dir="ltr">{{ item.site }}</bdi>
        </p>
        <PanelCopyText
          :text="item.reference"
          :label="t('panel.unknown.reference')"
        />
        <button
          v-if="can('orders.write')"
          class="button start"
          type="button"
          @click="closing = item.id"
        >
          {{ t('panel.unknown.close') }}
        </button>
      </article>
    </template>
    <PanelDialog
      v-model="isOpen"
      :title="t('panel.unknown.close.title')"
    >
      <p v-if="chosen?.amount">
        {{ t('panel.unknown.close.amount', { amount: rials(chosen.amount) }) }}
      </p>
      <p>{{ t('panel.unknown.close.text') }}</p>
      <form
        class="stack"
        @submit.prevent="close"
      >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.unknown.note')"
          :hint="t('panel.unknown.note.hint')"
          :problem="problem"
        >
          <textarea
            v-bind="field"
            v-model="note"
            maxlength="500"
          />
        </PanelField>
        <button
          class="button"
          :disabled="busy || !note.trim()"
        >
          {{ busy ? t('panel.saving') : t('panel.unknown.close') }}
        </button>
      </form>
    </PanelDialog>
  </div>
</template>

<style scoped>
.panel .payment { border: 2px solid var(--color-danger); }
.start { justify-self: start; }
ol { display: grid; gap: 0.5rem; margin: 0; padding-inline-start: 1.25rem; }
</style>
