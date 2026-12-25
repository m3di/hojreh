<script setup lang="ts">
import { ORDER_KEY_HEADER } from '#shared/paths'
import type { MessageKey } from '~/utils/messages'
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

type Order = Serialized<OperationOutput<'orders.track'>>

const route = useRoute()
const { t, language, money, date } = useLanguage()
const request = useRequestFetch()
const explain = useProblem()
const number = String(route.params.number)
// The server has taken it out of the address, so that no log gets it.
const key = useRequestEvent()?.context.orderKey ?? String(route.query.key ?? '')
const read = () => request(`/api/storefront/orders/${encodeURIComponent(number)}`, { query: { language: language.value }, headers: { [ORDER_KEY_HEADER]: key } }) as Promise<Order>
const { data, error } = await useAsyncData(`order:${number}:${language.value}`, read)
if (error.value || !data.value) showFailure(error.value)
const order = computed(() => data.value!)
usePageHead(() => ({ title: t('shop.order', { number: order.value.number }), noindex: true }))

const pending = computed(() => order.value.paymentState === 'pending' && order.value.fulfilment !== 'cancelled')
const online = computed(() => pending.value && order.value.payment.flow === 'online')
/** The last try is decided and was refused, or none was made. */
const refused = computed(() => online.value && order.value.payment.last === 'failed')
const transfer = computed(() => pending.value && order.value.payment.flow === 'transfer')
/** The order has ended, but the money may have been sent. */
const lateTransfer = computed(() => !pending.value && order.value.payment.canSendReference)
const title = computed((): MessageKey => {
  const { fulfilment, cancelReason, onHold } = order.value
  if (onHold) return 'shop.order.state.onHold'
  if (refused.value) return 'shop.pay.failed'
  if (online.value) return 'shop.pay.waiting'
  if (transfer.value || (lateTransfer.value && order.value.payment.transferSent)) return order.value.payment.transferSent ? 'shop.pay.transfer.sent' : 'shop.pay.transfer'
  if (fulfilment === 'cancelled') return cancelReason === 'unpaid' ? 'shop.order.state.ended' : 'shop.order.state.cancelled'
  return `shop.order.state.${fulfilment}`
})
const good = computed(() => !pending.value && !order.value.onHold && order.value.fulfilment !== 'cancelled')

/** While the bank decides, the page asks the shop: often at first, then less. Never while nobody is looking. */
let timer: ReturnType<typeof setTimeout> | undefined
let asked = 0
function watchPayment() {
  clearTimeout(timer)
  if (!online.value || refused.value || asked > 40) return
  timer = setTimeout(async () => {
    asked++
    if (!document.hidden) await read().then((value) => { data.value = value }).catch(() => {})
    watchPayment()
  }, asked < 10 ? 3000 : 10_000)
}
onMounted(watchPayment)
onBeforeUnmount(() => clearTimeout(timer))

const busy = ref(false)
/** Until the script runs, a form would send what was typed to nowhere. */
const ready = ref(false)
onMounted(() => { ready.value = true })
const problem = ref('')
async function pay() {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    const { payAt } = await $fetch<{ payAt: string }>(`/api/storefront/orders/${order.value.number}/pay`, { method: 'POST', retry: 0, body: { key } })
    location.assign(payAt)
  }
  catch (failure) {
    busy.value = false
    problem.value = explain(failure)
    await read().then((value) => { data.value = value }).catch(() => {})
  }
}
/** Back from the bank with the browser's button: this page may be a kept copy. */
const shown = (event: PageTransitionEvent) => { if (event.persisted) location.reload() }
onMounted(() => window.addEventListener('pageshow', shown))
onBeforeUnmount(() => window.removeEventListener('pageshow', shown))

const reference = ref('')
const correcting = ref(false)
const wrongReference = ref('')
async function sendReference() {
  if (busy.value) return
  busy.value = true
  wrongReference.value = ''
  try {
    await $fetch(`/api/storefront/orders/${order.value.number}/transfer`, { method: 'POST', body: { key, reference: reference.value } })
    data.value = await read()
    correcting.value = false
    reference.value = ''
  }
  catch (failure) {
    wrongReference.value = apiFailure(failure).code === 'invalid_input' ? t('shop.pay.transfer.wrong') : explain(failure)
  }
  busy.value = false
}
</script>

<template>
  <div class="wrap page">
    <section
      class="state"
      :data-good="good"
      role="status"
    >
      <ShopIcon :name="good ? 'check' : 'box'" />
      <div>
        <h1>{{ t(title) }}</h1>
        <p v-if="order.test">
          <mark>{{ t('shop.pay.test') }}</mark>
        </p>
        <p>
          <b>{{ t('shop.order', { number: order.number }) }}</b>
          <small>{{ t('shop.order.placedAt', { date: date(order.placedAt, { time: true }) }) }}</small>
        </p>
      </div>
    </section>

    <section
      v-if="online"
      class="box"
    >
      <p>{{ refused ? t('shop.pay.failed.text') : t('shop.pay.waiting.text') }}</p>
      <button
        class="button wide"
        type="button"
        :disabled="busy"
        @click="pay"
      >
        {{ busy ? t('shop.checkout.placing') : t('shop.pay.now', { amount: money(order.total) }) }}
      </button>
      <p
        class="problem"
        role="alert"
      >
        {{ problem }}
      </p>
      <p
        v-if="order.endsAt"
        class="muted"
      >
        {{ t('shop.pay.until', { date: date(order.endsAt, { time: true }) }) }}
      </p>
    </section>

    <section
      v-else-if="transfer || lateTransfer"
      class="box"
    >
      <template v-if="order.payment.transferSent && !correcting">
        <p>{{ t('shop.pay.transfer.sent.text') }}</p>
        <button
          class="button button-quiet"
          type="button"
          @click="correcting = true"
        >
          {{ t('shop.pay.transfer.correct') }}
        </button>
      </template>
      <template v-else>
        <p>{{ lateTransfer ? t('shop.pay.transfer.late') : t('shop.pay.transfer.text', { amount: money(order.total) }) }}</p>
        <dl
          v-if="transfer"
          class="facts"
        >
          <div
            v-for="(item, index) in order.payment.instructions"
            :key="index"
          >
            <dt>{{ item.label }}</dt>
            <dd><bdi>{{ item.value }}</bdi></dd>
          </div>
        </dl>
        <form
          method="post"
          @submit.prevent="sendReference"
        >
          <FormField
            v-model="reference"
            :label="t('shop.pay.transfer.reference')"
            :problem="wrongReference"
            name="reference"
            autocomplete="off"
            dir="ltr"
            maxlength="40"
            required
          />
          <button
            class="button wide"
            :disabled="busy || !ready"
          >
            {{ t('shop.pay.transfer.send') }}
          </button>
        </form>
        <p
          v-if="order.endsAt"
          class="muted"
        >
          {{ t('shop.pay.until', { date: date(order.endsAt, { time: true }) }) }}
        </p>
      </template>
    </section>

    <section
      v-if="order.shipping.trackingCode || order.shipping.trackingUrl || order.shipping.carrier"
      class="box"
    >
      <h2>{{ t('shop.order.parcel') }}</h2>
      <p>
        {{ order.shipping.carrier }} <b v-if="order.shipping.trackingCode"><bdi>{{ order.shipping.trackingCode }}</bdi></b>
      </p>
      <a
        v-if="order.shipping.trackingUrl"
        class="button"
        :href="order.shipping.trackingUrl"
        target="_blank"
        rel="noopener noreferrer"
      >{{ t('shop.order.follow') }}</a>
    </section>

    <div class="parts">
      <section>
        <h2>{{ t('shop.order.items') }}</h2>
        <ul class="plain-list items">
          <li
            v-for="(item, index) in order.items"
            :key="index"
          >
            <span class="photo">
              <ShopImage
                v-if="item.image"
                :image="item.image"
                sizes="56px"
                fill
                alt=""
              />
            </span>
            <span class="name">{{ item.title }}<small v-if="item.options.length"> {{ item.options.map(option => option.label).join(' / ') }}</small>
              <small>× {{ t('shop.number', { count: item.quantity }) }}</small></span>
            <bdi>{{ money(item.total) }}</bdi>
          </li>
        </ul>
        <OrderSums
          :subtotal="order.subtotal"
          :discount="order.discount"
          :delivery="order.delivery.price"
          :total="order.total"
        />
      </section>
      <section>
        <dl class="facts">
          <div>
            <dt>{{ t('shop.pay') }}</dt>
            <dd>{{ order.payment.name }}<small>{{ t(`shop.pay.state.${order.paymentState}`) }}</small></dd>
          </div>
          <div>
            <dt>{{ t('shop.basket.delivery') }}</dt>
            <dd>{{ order.delivery.name }}</dd>
          </div>
          <div>
            <dt>{{ t('shop.order.receiver') }}</dt>
            <dd>{{ order.customer.name }}<small><bdi dir="ltr">{{ order.customer.phone }}</bdi></small><small>{{ order.customer.province === order.customer.city ? order.customer.city : [order.customer.province, order.customer.city].join(language === 'fa' ? '، ' : ', ') }}</small></dd>
          </div>
        </dl>
        <h2>{{ t('shop.order.history') }}</h2>
        <ol class="plain-list history">
          <li
            v-for="(event, index) in order.timeline"
            :key="index"
          >
            {{ t(`shop.order.event.${event.type}` as MessageKey) }}
            <small>{{ date(event.at, { time: true }) }}</small>
          </li>
        </ol>
        <p class="muted">
          {{ t('shop.order.keep') }}
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.page { display: grid; gap: calc(var(--space) * 1.5); max-inline-size: 60rem; padding-block-start: calc(var(--space) * 1.5); }
.state { display: flex; align-items: flex-start; gap: 1rem; padding: 1.25rem; border-radius: var(--radius); background: var(--color-surface-sunken); color: var(--ink); }
.state[data-good='true'] { background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.state :deep(.icon) { inline-size: 2rem; block-size: 2rem; margin-block-start: 0.2rem; }
.state h1 { margin-block-end: 0.25rem; font-size: 1.4rem; }
.state p { margin: 0; }
small { display: block; font-size: 0.85rem; }
.box { display: grid; gap: 0.75rem; padding: 1.25rem; border: 1px solid var(--color-border); border-radius: var(--radius); }
.box > * { margin: 0; }
.box .button { justify-self: start; }
.box .wide { inline-size: 100%; min-block-size: 48px; font-weight: 700; }
.muted { color: var(--color-text-muted); font-size: 0.9rem; }
.problem { color: var(--color-danger-text); }
.problem:empty { display: none; }
h2 { margin-block-end: 0.5rem; font-size: 1.15rem; }
.parts { display: grid; gap: calc(var(--space) * 1.5) clamp(1.5rem, 5vw, 4rem); }
.parts > * { min-inline-size: 0; }
@media (min-width: 48rem) { .parts { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); } }
.items { margin-block-end: 1rem; }
.items li { display: grid; grid-template-columns: 3.5rem minmax(0, 1fr) auto; align-items: center; gap: 0.75rem; padding-block: 0.5rem; border-block-end: 1px solid var(--color-border); }
.photo { position: relative; overflow: hidden; inline-size: 3.5rem; block-size: 3.5rem; border-radius: var(--radius); background: var(--color-surface-sunken); }
.name { overflow-wrap: anywhere; }
.name small { color: var(--color-text-muted); }
.facts { display: grid; gap: 0.6rem; margin: 0 0 1.25rem; }
.facts div { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: 1rem; }
.facts dt { color: var(--color-text-muted); }
.facts dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
.history li { padding-block: 0.4rem; padding-inline-start: 0.9rem; border-inline-start: 2px solid var(--color-border); }
.history li:last-child { border-color: var(--color-text); font-weight: 600; }
.history small { color: var(--color-text-muted); font-weight: 400; }
</style>
