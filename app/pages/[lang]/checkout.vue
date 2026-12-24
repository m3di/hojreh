<script setup lang="ts">
import { readContact } from '#shared/contact'
import type { ContactField } from '#shared/contact'
import { serves } from '#shared/delivery'
import { basketPath, orderPath } from '#shared/paths'
import type { MessageKey } from '~/utils/messages'
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

type Checkout = Serialized<OperationOutput<'checkout.get'>>
type Field = ContactField | 'delivery' | 'payment'

const { t, language, money } = useLanguage()
const { load } = useStorefront()
const { basket, pieces } = useBasket()
const explain = useProblem()
const { data, error } = await useAsyncData('checkout', () => load<Checkout>('checkout'))
if (error.value || !data.value) showFailure(error.value)
const checkout = computed(() => data.value!)
watch(checkout, (value) => { basket.value = value.basket }, { immediate: true })
onMounted(() => { pieces.value = checkout.value.basket.count })
usePageHead(() => ({ title: t('shop.checkout'), noindex: true }))

const view = computed(() => basket.value ?? checkout.value.basket)
/** The shop delivers to one province only: nobody has to look for it. */
const onlyProvince = (country: string) => {
  const list = checkout.value.countries.find(item => item.code === country)?.provinces
  return list?.length === 1 ? list[0]!.id : ''
}
const home = checkout.value.countries[0]?.code ?? ''
const form = reactive<Record<ContactField, string>>({
  name: '', phone: '', country: home, province: onlyProvince(home), city: '', address: '', postalCode: '', note: '',
})
const delivery = ref('')
const payment = ref('')

const names = computed(() => new Intl.DisplayNames([language.value], { type: 'region' }))
const countries = computed(() => checkout.value.countries.map(({ code }) => ({ value: code, label: names.value.of(code) ?? code })))
const provinces = computed(() => checkout.value.countries.find(item => item.code === form.country)?.provinces?.map(({ id, name }) => ({ value: id, label: name })))
watch(() => form.country, (country) => { form.province = onlyProvince(country) })

const placeKnown = computed(() => !!form.country && !!form.province.trim())
const ways = computed(() => placeKnown.value ? view.value.delivery.filter(method => serves(method.regions, form.country, form.province)) : [])
watch(ways, (list) => {
  if (!list.some(item => item.id === delivery.value)) delivery.value = list.length === 1 ? list[0]!.id : ''
}, { immediate: true })
const shipping = computed(() => ways.value.find(item => item.id === delivery.value)?.price ?? null)
const total = computed(() => shipping.value && { amount: view.value.goods.amount + shipping.value.amount, currency: shipping.value.currency })
/** When the price of the delivery will be known. */
const later = computed(() => {
  if (shipping.value) return null
  if (placeKnown.value) return ways.value.length ? t('shop.basket.delivery.laterWay') : null
  return t(provinces.value ? 'shop.basket.delivery.later' : 'shop.basket.delivery.laterAddress')
})
const payments = computed(() => checkout.value.payment.filter(item => item.maxAmount === null || (total.value?.amount ?? 0) <= item.maxAmount))
watch(payments, (list) => {
  if (!list.some(item => item.id === payment.value)) payment.value = list.length === 1 ? list[0]!.id : ''
}, { immediate: true })
const online = computed(() => checkout.value.payment.find(item => item.id === payment.value)?.flow === 'online' && total.value?.amount !== 0)

const wrong = ref<Partial<Record<Field, string>>>({})
const problem = ref('')
const busy = ref(false)
const page = useTemplateRef('page')

function markWrong(fields: Field[]) {
  wrong.value = Object.fromEntries(fields.map(field => [field, t(`shop.checkout.wrong.${field}` as MessageKey)]))
  problem.value = t('shop.checkout.wrong')
  nextTick(() => page.value?.querySelector<HTMLElement>('[aria-invalid]')?.focus())
}
/** Once a field was wrong, it is checked again while it is corrected. */
watch(form, () => {
  if (!Object.keys(wrong.value).length) return
  const still = new Set<string>(readContact(form).wrong)
  wrong.value = Object.fromEntries(Object.entries(wrong.value).filter(([field]) => !(field in form) || still.has(field)))
})
/** What was said about the whole form goes with the last wrong field. */
watch(() => Object.values(wrong.value).some(Boolean), (some) => { if (!some && problem.value === t('shop.checkout.wrong')) problem.value = '' })
watch([delivery, payment], () => { wrong.value = { ...wrong.value, delivery: undefined, payment: undefined } })

const kept = useKeptOrder()
/** Opens an order that was placed although no answer came. False when there is none. */
async function openPlaced(): Promise<boolean> {
  const placed = await kept.find().catch(() => null)
  if (!placed) return false
  kept.forget()
  pieces.value = 0
  await navigateTo(orderPath(language.value, placed.number, placed.key), { replace: true })
  return true
}
/** Until the script runs, the form would send what was typed to nowhere. */
const ready = ref(false)
onMounted(() => {
  ready.value = true
  void openPlaced()
})

async function place() {
  if (busy.value) return
  problem.value = ''
  const fields: Field[] = [...readContact(form).wrong]
  if (placeKnown.value && !delivery.value) fields.push('delivery')
  if (!payment.value) fields.push('payment')
  if (fields.length || !total.value) return markWrong(fields)
  wrong.value = {}
  busy.value = true
  const seen = view.value.fingerprint
  try {
    const { number, key, payAt } = await $fetch<{ number: string, key: string, payAt: string | null }>('/api/storefront/checkout', {
      method: 'POST',
      retry: 0,
      body: { language: language.value, key: kept.keyFor(seen), fingerprint: seen, contact: { ...form }, delivery: delivery.value, payment: payment.value, expectedTotal: total.value.amount },
    })
    kept.forget()
    pieces.value = 0
    const path = orderPath(language.value, number, key)
    if (!payAt) return await navigateTo(path, { replace: true })
    // Whoever comes back from the bank with the browser's button finds the order and not this form.
    history.replaceState(history.state, '', path)
    location.assign(payAt)
  }
  catch (failure) {
    busy.value = false
    await failed(failure)
  }
}

async function failed(failure: unknown) {
  const { code, details = {} } = apiFailure(failure)
  if (code === 'internal') {
    problem.value = t('shop.checkout.unknown')
    return
  }
  const issues = (details.issues as { path: string }[] | undefined)?.map(issue => issue.path.replace(/^contact\./, '') as Field)
  if (issues?.length) return markWrong(issues)
  // An earlier tap has made the order after all.
  if (details.reason === 'basket_empty' && await openPlaced()) return
  problem.value = explain(failure)
  // Whatever the server refused, the page shows how things are now.
  await load<Checkout>('checkout').then((value) => { data.value = value }).catch(() => {})
}

/** A page that the browser kept from before the payment is out of date. */
const shown = (event: PageTransitionEvent) => { if (event.persisted) location.reload() }
onMounted(() => window.addEventListener('pageshow', shown))
onBeforeUnmount(() => window.removeEventListener('pageshow', shown))

const stopped = computed(() => !view.value.ordering.open || view.value.changed || !!view.value.minimum)
</script>

<template>
  <div class="wrap page">
    <h1>{{ t('shop.checkout') }}</h1>
    <div v-if="!view.lines.length && !busy">
      <p>{{ t('shop.basket.empty') }}</p>
      <p role="alert">
        {{ problem }}
      </p>
      <NuxtLink
        class="button"
        :to="basketPath(language)"
      >{{ t('shop.basket') }}</NuxtLink>
    </div>
    <!-- The discount code has a form of its own, and forms cannot stand inside each other: the button names this one. -->
    <div
      v-else
      class="parts"
    >
      <form
        id="checkout-form"
        ref="page"
        class="steps"
        method="post"
        novalidate
        @submit.prevent="place"
      >
        <fieldset>
          <legend>{{ t('shop.checkout.who') }}</legend>
          <div class="fields">
            <FormField
              v-model="form.name"
              :label="t('shop.checkout.name')"
              :problem="wrong.name"
              name="name"
              autocomplete="name"
              maxlength="80"
              required
            />
            <FormField
              v-model="form.phone"
              :label="t('shop.checkout.phone')"
              :hint="t('shop.checkout.phone.hint')"
              :problem="wrong.phone"
              type="tel"
              name="tel"
              inputmode="tel"
              autocomplete="tel"
              dir="ltr"
              maxlength="30"
              required
            />
          </div>
        </fieldset>
        <fieldset>
          <legend>{{ t('shop.checkout.where') }}</legend>
          <div class="fields">
            <FormField
              v-if="countries.length > 1"
              v-model="form.country"
              class="wide"
              :label="t('shop.checkout.country')"
              :options="countries"
              :problem="wrong.country"
              name="country"
              autocomplete="country"
            />
            <FormField
              v-model="form.province"
              :label="provinces ? t('shop.checkout.province') : t('shop.checkout.region')"
              :options="provinces"
              :empty="t('shop.checkout.choose')"
              :problem="wrong.province"
              name="province"
              autocomplete="address-level1"
              maxlength="80"
              required
            />
            <FormField
              v-model="form.city"
              :label="t('shop.checkout.city')"
              :problem="wrong.city"
              name="city"
              autocomplete="address-level2"
              maxlength="80"
              required
            />
            <FormField
              v-model="form.address"
              class="wide"
              :label="t('shop.checkout.address')"
              :hint="t('shop.checkout.address.hint')"
              :problem="wrong.address"
              multiline
              name="address"
              autocomplete="street-address"
              maxlength="400"
              required
            />
            <FormField
              v-model="form.postalCode"
              :label="t('shop.checkout.postalCode')"
              :problem="wrong.postalCode"
              name="postal-code"
              :inputmode="form.country === 'IR' ? 'numeric' : 'text'"
              autocomplete="postal-code"
              dir="ltr"
              maxlength="20"
              :required="form.country === 'IR'"
            />
            <FormField
              v-model="form.note"
              class="wide"
              :label="t('shop.checkout.note')"
              :problem="wrong.note"
              multiline
              name="note"
              autocomplete="off"
              maxlength="500"
            />
          </div>
        </fieldset>
        <fieldset :aria-describedby="wrong.delivery ? 'delivery-problem' : undefined">
          <legend>{{ t('shop.checkout.delivery') }}</legend>
          <p
            v-if="!ways.length"
            class="muted"
            role="status"
          >
            {{ placeKnown ? t('shop.checkout.noDelivery') : t('shop.checkout.addressFirst') }}
          </p>
          <label
            v-for="method in ways"
            :key="method.id"
            class="choice"
          >
            <input
              v-model="delivery"
              type="radio"
              name="delivery"
              :value="method.id"
              :aria-invalid="!!wrong.delivery || undefined"
            >
            <span>
              <b>{{ method.name }}</b>
              <small v-if="method.description">{{ method.description }}</small>
            </span>
            <bdi>{{ method.price.amount ? money(method.price) : t('shop.basket.delivery.free') }}</bdi>
          </label>
          <p
            id="delivery-problem"
            class="problem"
          >
            {{ wrong.delivery }}
          </p>
        </fieldset>
        <fieldset :aria-describedby="wrong.payment ? 'payment-problem' : undefined">
          <legend>{{ t('shop.checkout.payment') }}</legend>
          <p
            v-if="!payments.length"
            class="muted"
          >
            {{ t('shop.checkout.noPayment') }}
          </p>
          <label
            v-for="method in payments"
            :key="method.id"
            class="choice"
          >
            <input
              v-model="payment"
              type="radio"
              name="payment"
              :value="method.id"
              :aria-invalid="!!wrong.payment || undefined"
            >
            <span>
              <b>{{ method.name }}</b>
              <small v-if="method.test">{{ t('shop.pay.test') }}</small>
            </span>
          </label>
          <p
            id="payment-problem"
            class="problem"
          >
            {{ wrong.payment }}
          </p>
        </fieldset>
      </form>
      <section class="side">
        <h2>{{ t('shop.checkout.summary') }}</h2>
        <ul class="plain-list">
          <li
            v-for="line in view.lines"
            :key="line.variant"
          >
            <span>{{ line.title }}<small v-if="line.options.length"> ({{ line.options.map(option => option.label).join(' / ') }})</small> × {{ t('shop.number', { count: line.quantity }) }}</span>
            <bdi>{{ money(line.total) }}</bdi>
          </li>
        </ul>
        <DiscountForm :basket="view" />
        <OrderSums
          :subtotal="view.subtotal"
          :discount="view.discount"
          :delivery="shipping"
          :later="later"
          :total="total ?? view.goods"
        />
        <p
          v-if="stopped"
          class="problem"
          role="status"
        >
          <template v-if="!view.ordering.open">
            {{ view.ordering.message || t('shop.basket.paused') }}
          </template>
          <template v-else-if="view.minimum">
            {{ t('shop.basket.minimum', { amount: money(view.minimum) }) }}
          </template>
          <template v-else>
            {{ t('shop.problem.changed') }}
          </template>
          <NuxtLink :to="basketPath(language)">{{ t('shop.basket.see') }}</NuxtLink>
        </p>
        <p
          class="problem"
          role="alert"
        >
          {{ problem }}
        </p>
        <button
          class="button go"
          form="checkout-form"
          :disabled="!ready || busy || stopped || !checkout.payment.length"
        >
          {{ busy ? t('shop.checkout.placing') : online ? t('shop.checkout.placePay') : t('shop.checkout.place') }}
        </button>
      </section>
    </div>
  </div>
</template>

<style scoped>
.page { padding-block-start: calc(var(--space) * 1.5); }
.parts { display: grid; gap: calc(var(--space) * 1.5) clamp(1.5rem, 5vw, 4rem); }
.steps { display: grid; gap: calc(var(--space) * 1.5); min-inline-size: 0; }
fieldset { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
legend { margin-block-end: 0.5rem; padding: 0; font-family: var(--font-heading); font-size: 1.2rem; font-weight: var(--heading-weight); }
.fields { display: grid; gap: 0.35rem 1rem; }
.muted { margin: 0; color: var(--color-text-muted); }
.problem { margin: 0; color: var(--color-danger-text); }
.choice { display: flex; align-items: center; gap: 0.75rem; min-block-size: 56px; margin-block-end: 0.5rem; padding: 0.5rem 1rem; border: 2px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface-raised); color: var(--ink); cursor: pointer; }
.choice:has(:checked) { border-color: var(--color-text); }
.choice:has(:focus-visible) { outline: 2px solid var(--color-focus); outline-offset: 2px; }
.choice input { flex: none; inline-size: 1.25rem; block-size: 1.25rem; margin: 0; accent-color: var(--color-primary); }
.choice span { display: grid; flex: 1; min-inline-size: 0; }
.choice small { color: var(--ink-muted); }
.side { display: grid; align-content: start; gap: 1rem; }
.side h2 { margin: 0; font-size: 1.2rem; }
.side li { display: flex; justify-content: space-between; gap: 1rem; padding-block: 0.3rem; }
.side li span { overflow-wrap: anywhere; }
.side li bdi { flex: none; }
.go { inline-size: 100%; min-block-size: 52px; font-weight: 700; }
@media (min-width: 40rem) {
  .fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fields .wide { grid-column: 1 / -1; }
}
@media (min-width: 60rem) {
  .parts { grid-template-columns: minmax(0, 1.6fr) minmax(19rem, 1fr); }
  .side { position: sticky; inset-block-start: 6rem; align-self: start; padding: 1.25rem; border: 1px solid var(--color-border); border-radius: var(--radius); }
}
</style>
