<script setup lang="ts">
import type { Attention } from '#shared/orders'
import { canCancel, moneyKept, progressOf, warningOf, weightiestAnswer } from '~/forms/order'
import type { Answer, Step, WarningAction } from '~/forms/order'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, date } = useLanguage()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const { stateOf, rials } = useOrderText()
const { confirm } = useConfirm()
const { done } = useToast()
const countAgain = useCountOrders()
const { busy, problem, act } = useAction()

const number = String(route.params.order)
useHead({ title: () => t('panel.orders.order', { number }) })
const { data, error, refresh } = await useAsyncData(`panel-order-${number}`, async () => {
  const [order, customer] = await Promise.all([
    operation('orders.get', { order: number }),
    can('customers.read') ? operation('orders.get-customer', { order: number }) : null,
  ])
  return { order, customer }
}, { deep: false })

const order = computed(() => data.value?.order ?? null)
const progress = computed(() => order.value && progressOf(order.value))
const mayWrite = computed(() => can('orders.write'))
const provider = computed(() => order.value ? pick(order.value.payment.name) : '')
const update = () => Promise.all([refresh(), countAgain()])
/** What changed, and what to do next, stands at the top. */
async function finished() {
  answer.value = null
  await update()
  window.scrollTo(0, 0)
}

/** After each try the page shows how the order is now: somebody else may have been quicker. */
const run = (work: () => Promise<unknown>) => act(async () => {
  try {
    await work()
  }
  finally {
    await update()
  }
})

const dialog = ref<'ship' | 'cancel' | 'refund' | 'resolve' | null>(null)
const resolving = ref<Attention | null>(null)
/** Cancelling from the warning about a transfer says that somebody has looked for it. */
const nothingArrived = ref(false)
const isOpen = computed({ get: () => dialog.value !== null, set: value => void (value || (dialog.value = null)) })

/** What the provider said when it was asked just now. */
const answer = ref<Answer | null>(null)
const answerText = computed(() => answer.value ? t(`panel.orders.checked.${answer.value}`, { provider: provider.value }) : '')
/** The warning whose question the answer belongs to; without one it stands with the next step. */
const asksAbout = computed(() => order.value?.attention.find(item => warningOf(item, order.value!).actions.includes('check-payment')) ?? null)
const amounts = computed(() => ({ amount: rials(order.value?.total ?? 0), number }))
const reference = computed(() => data.value?.customer?.writtenByCustomer.transferReference ?? null)

async function step(name: Step) {
  answer.value = null
  switch (name) {
    case 'cancel': return askToCancel()
    case 'reopen': {
      if (!await confirm({
        title: { key: 'panel.orders.reopen.title', values: { number } },
        lines: [{ key: 'panel.orders.reopen.text' }],
        confirm: 'panel.orders.reopen.confirm',
      })) return
      return void await run(async () => {
        await operation('orders.reopen', { order: number })
        done('panel.orders.reopen.done', { number })
      })
    }
    case 'ship': return void (dialog.value = 'ship')
    case 'prepare': return void await run(async () => {
      await operation('orders.prepare', { order: number })
      done('panel.orders.prepare.done', { number })
    })
    case 'deliver': {
      const owes = order.value?.paymentState === 'on-delivery'
      if (!await confirm({
        title: { key: 'panel.orders.deliver.title', values: { number } },
        lines: [owes ? { key: 'panel.orders.deliver.owes', values: amounts.value } : { key: 'panel.orders.deliver.text' }],
        confirm: 'panel.orders.deliver.confirm',
      })) return
      return void await run(async () => {
        await operation('orders.deliver', { order: number })
        done('panel.orders.deliver.done', { number })
      })
    }
    case 'collect-cash': {
      if (!await confirm({
        title: { key: 'panel.orders.collect.title', values: amounts.value },
        lines: [{ key: 'panel.orders.collect.text' }],
        confirm: 'panel.orders.collect.confirm',
      })) return
      return void await run(async () => {
        await operation('orders.collect-cash', { order: number })
        done('panel.orders.collect.done', amounts.value)
      })
    }
    case 'confirm-transfer': {
      if (!await confirm({
        title: { key: 'panel.orders.transfer.title', values: amounts.value },
        lines: [
          { key: 'panel.orders.transfer.text' },
          ...reference.value ? [{ key: 'panel.orders.transfer.reference' as const, values: { reference: reference.value } }] : [],
          ...order.value?.fulfilment === 'cancelled' ? [{ key: order.value.cancelReason === 'unpaid' ? 'panel.orders.transfer.ended' as const : 'panel.orders.transfer.cancelled' as const }] : [],
        ],
        confirm: 'panel.orders.transfer.confirm',
      })) return
      return void await run(async () => {
        await operation('orders.confirm-transfer', { order: number })
        done('panel.orders.transfer.done', amounts.value)
      })
    }
    case 'check-payment': return void await run(async () => {
      answer.value = weightiestAnswer((await operation('orders.check-payment', { order: number })).answers)
    })
  }
}

function askToCancel(looked = false) {
  nothingArrived.value = looked
  dialog.value = 'cancel'
}

async function settle(attention: Attention, action: WarningAction) {
  answer.value = null
  switch (action) {
    case 'check-payment':
    case 'reopen':
    case 'confirm-transfer': return step(action)
    case 'cancel': return askToCancel(true)
    case 'refund': return void (dialog.value = action)
    case 'resolve':
      resolving.value = attention
      return void (dialog.value = 'resolve')
    case 'seen': return void await run(() => operation('orders.clear-attention', { order: number, attention }))
  }
}

const link = ref<string | null>(null)
const showLink = () => act(async () => {
  const { url } = await operation('orders.get-link', { order: number })
  link.value = url
  if (await copyText(url)) done('panel.orders.link.copied')
})

const shipping = computed(() => {
  const { carrier = null, trackingCode = null, trackingUrl = null } = order.value?.shipping ?? {}
  return carrier || trackingCode || trackingUrl ? { carrier, trackingCode, trackingUrl } : null
})
const isTransfer = computed(() => order.value?.payment.flow === 'transfer')
const paymentText = computed(() => {
  const { value } = order
  if (!value) return ''
  if (value.paymentState === 'void' && value.payment.flow === 'on-delivery') return t('panel.orders.payment.none')
  return t(`panel.option.paymentState.${value.paymentState}`)
})
</script>

<template>
  <PanelFailed
    v-if="error || !order || !progress"
    :error="error"
    @retry="refresh()"
  />
  <div
    v-else
    class="stack-wide"
  >
    <PanelHeader
      class="whole-title"
      :title="t('panel.orders.order', { number })"
      :back="{ to: '/panel/orders', label: t('panel.orders.title') }"
    >
      <span
        class="badge"
        :class="stateOf({ ...order, transferSent: order.payment.transferSent }).tone"
      >{{ stateOf({ ...order, transferSent: order.payment.transferSent }).text }}</span>
    </PanelHeader>
    <p
      v-if="order.test"
      class="note test"
    >
      <strong>{{ t('panel.orders.test') }}.</strong> {{ t('panel.orders.test.text') }}
    </p>

    <PanelOrderWarning
      v-for="attention in order.attention"
      :key="attention"
      :attention="attention"
      :order="order"
      :provider="provider"
      :busy="busy"
      @act="settle(attention, $event)"
    >
      <p role="status">
        {{ asksAbout === attention ? answerText : '' }}
      </p>
    </PanelOrderWarning>

    <section
      class="card"
      aria-labelledby="now"
    >
      <h2 id="now">
        {{ t(`panel.orders.now.${progress.situation}`) }}
      </h2>
      <p>
        {{ t(`panel.orders.now.${progress.situation}.text`, amounts) }}
        <template v-if="order.endsAt && order.paymentState === 'pending'">
          {{ t(order.payment.transferSent ? 'panel.orders.held.until' : 'panel.orders.ends.at', { date: date(order.endsAt, { time: true }) }) }}
        </template>
      </p>
      <div
        v-if="isTransfer && reference && ['pending', 'void'].includes(order.paymentState)"
        class="facts"
      >
        <span>{{ t('panel.orders.transfer.amount') }} <strong>{{ rials(order.total) }}</strong></span>
        <span>{{ t('panel.orders.transfer.written') }} <strong><bdi>{{ reference }}</bdi></strong></span>
      </div>
      <div
        v-if="mayWrite && (progress.next || progress.others.length)"
        class="row steps"
      >
        <button
          v-if="progress.next"
          class="button"
          type="button"
          :disabled="busy"
          @click="step(progress.next)"
        >
          {{ t(`panel.orders.step.${progress.next}`) }}
        </button>
        <button
          v-for="other in progress.others"
          :key="other"
          class="button button-quiet"
          type="button"
          :disabled="busy"
          @click="step(other)"
        >
          {{ t(other === 'deliver' && order.paymentState === 'on-delivery' ? 'panel.orders.step.deliver.owes' : `panel.orders.step.${other}`) }}
        </button>
      </div>
      <p
        role="status"
        class="answer"
      >
        {{ asksAbout ? '' : answerText }}
      </p>
      <FormError :message="problem" />
    </section>

    <div class="sides">
      <PanelOrderItems :order="order" />
      <div class="stack-wide">
        <PanelOrderCustomer
          v-if="data?.customer"
          :customer="data.customer"
        />
        <section
          v-if="shipping"
          class="card"
        >
          <h2>{{ t('panel.orders.parcel') }}</h2>
          <p>
            <template v-if="shipping.carrier">
              <bdi>{{ shipping.carrier }}</bdi>
            </template>
            <template v-if="shipping.trackingCode">
              {{ ' ' }}<bdi dir="ltr">{{ shipping.trackingCode }}</bdi>
            </template>
          </p>
          <div class="row">
            <a
              v-if="shipping.trackingUrl"
              class="button button-quiet"
              :href="shipping.trackingUrl"
              target="_blank"
              rel="noopener noreferrer"
            >{{ t('panel.orders.parcel.follow') }}</a>
            <button
              v-if="mayWrite && order.fulfilment === 'shipped'"
              class="button button-quiet"
              type="button"
              @click="dialog = 'ship'"
            >
              {{ t('panel.edit') }}
            </button>
          </div>
        </section>
        <section class="card">
          <h2>{{ t('panel.orders.payment') }}</h2>
          <p>
            <bdi>{{ provider }}</bdi>: <strong>{{ paymentText }}</strong>
          </p>
          <details v-if="order.payments.length > 1 || order.payments.some(item => item.transactionId)">
            <summary>{{ t('panel.orders.payments') }}</summary>
            <ul class="list">
              <li
                v-for="(item, index) in order.payments"
                :key="index"
                class="event"
              >
                <strong>{{ rials(item.amount) }}</strong> · {{ t(`panel.orders.payment.${item.state}`) }}
                <small class="muted">
                  {{ date(item.paidAt ?? item.createdAt, { time: true }) }}
                  <template v-if="item.transactionId && item.transactionId !== number"> · {{ t('panel.orders.payment.transaction', { reference: item.transactionId }) }}</template>
                </small>
              </li>
            </ul>
          </details>
          <ul
            v-if="order.refunds.length"
            class="list"
          >
            <li
              v-for="(item, index) in order.refunds"
              :key="index"
              class="event"
            >
              <strong>{{ t('panel.orders.refund.row', { amount: rials(item.amount) }) }}</strong>
              <small class="muted">{{ date(item.at, { time: true }) }}<template v-if="item.reference"> · {{ t('panel.orders.payment.transaction', { reference: item.reference }) }}</template></small>
            </li>
          </ul>
        </section>
        <section class="card">
          <h2>{{ t('panel.orders.more') }}</h2>
          <div class="row tools">
            <NuxtLink
              v-if="data?.customer"
              :to="`/panel/orders/${number}/slip`"
              class="button button-quiet"
            >
              {{ t('panel.orders.slip') }}
            </NuxtLink>
            <button
              v-if="can('customers.read')"
              class="button button-quiet"
              type="button"
              :disabled="busy"
              @click="showLink"
            >
              <PanelIcon name="link" />{{ t('panel.orders.link') }}
            </button>
            <button
              v-if="mayWrite && order.fulfilment === 'shipped' && !shipping"
              class="button button-quiet"
              type="button"
              @click="dialog = 'ship'"
            >
              {{ t('panel.orders.ship.add') }}
            </button>
            <button
              v-if="mayWrite && moneyKept(order) > 0"
              class="button button-quiet"
              type="button"
              @click="dialog = 'refund'"
            >
              {{ t('panel.orders.refund.title') }}
            </button>
            <button
              v-if="mayWrite && canCancel(order)"
              class="button button-quiet"
              type="button"
              @click="askToCancel()"
            >
              {{ t('panel.orders.cancel') }}
            </button>
          </div>
          <template v-if="link">
            <p class="muted">
              {{ t('panel.orders.link.text') }}
            </p>
            <PanelCopyText
              :text="link"
              :label="t('panel.orders.link')"
            />
          </template>
        </section>
      </div>
    </div>
    <PanelOrderTimeline
      :order="order"
      @changed="refresh()"
    />

    <PanelOrderShipDialog
      v-if="dialog === 'ship'"
      v-model="isOpen"
      :order="number"
      :shipping="order.shipping"
      :is-sent="order.fulfilment === 'shipped'"
      @done="finished"
    />
    <PanelOrderCancelDialog
      v-if="dialog === 'cancel'"
      v-model="isOpen"
      :nothing-arrived="nothingArrived"
      :order="order"
      @done="finished"
    />
    <PanelOrderRefundDialog
      v-if="dialog === 'refund'"
      v-model="isOpen"
      :order="order"
      @done="finished"
      @changed="update"
    />
    <PanelOrderResolveDialog
      v-if="dialog === 'resolve' && resolving"
      v-model="isOpen"
      :order="order"
      :attention="resolving"
      @done="finished"
    />
  </div>
</template>

<style scoped>
/* The number stays in one piece: what stands beside it goes below instead. */
.whole-title :deep(h1) { flex-basis: max-content; }
.panel .test { border: 1px dashed currentcolor; }
.steps .button, .tools .button { flex: 1 1 12rem; }
.steps .button:first-child:not(.button-quiet) { min-block-size: 52px; }
.facts { display: grid; gap: 0.25rem; padding: 0.75rem 1rem; border-radius: 10px; background: var(--color-surface-sunken); overflow-wrap: anywhere; }
.answer:empty { display: none; }
.event { padding-block: 0.75rem; }
.event small { display: block; }
.sides { display: grid; gap: 1.5rem; grid-template-columns: minmax(0, 1fr); align-items: start; }
@media (min-width: 60rem) { .sides { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); } }
</style>
