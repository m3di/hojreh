<script setup lang="ts">
import { countryName } from '#shared/regions'
import { shortAddress, socialLinks } from '#shared/social'

/** The paper that goes into the parcel. What stands here is what is printed. */
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, date, listed, language } = useLanguage()
const { number: count, phoneText, rials } = useOrderText()
const route = useRoute()
const operation = useOperation()
const shop = useShop()
const number = String(route.params.order)
useHead({ title: () => t('panel.orders.slip.of', { number }) })
const { data, error, refresh } = await useAsyncData(`panel-slip-${number}`, async () => {
  const [order, customer] = await Promise.all([operation('orders.get', { order: number }), operation('orders.get-customer', { order: number })])
  return { order, customer: customer.writtenByCustomer, phone: customer.phone }
}, { deep: false })
const contact = computed(() => shop.value.settings.contact)
const print = () => window.print()
</script>

<template>
  <PanelFailed
    v-if="error || !data"
    :error="error"
    @retry="refresh()"
  />
  <div
    v-else
    class="stack-wide"
  >
    <PanelHeader
      class="screen-only"
      :title="t('panel.orders.slip')"
      :back="{ to: `/panel/orders/${number}`, label: t('panel.orders.order', { number }) }"
    >
      <button
        class="button"
        type="button"
        @click="print"
      >
        {{ t('panel.orders.slip.print') }}
      </button>
    </PanelHeader>
    <article class="slip">
      <header>
        <strong><bdi>{{ pick(shop.settings.name) }}</bdi></strong>
        <span><bdi>{{ number }}</bdi> · {{ date(data.order.placedAt) }}</span>
      </header>
      <p
        v-if="data.order.fulfilment === 'cancelled'"
        class="cancelled"
      >
        <strong>{{ t('panel.orders.slip.cancelled') }}</strong> {{ t('panel.orders.slip.cancelled.text') }}
      </p>
      <section class="receiver">
        <span>{{ t('panel.orders.slip.to') }}</span>
        <strong><bdi>{{ data.customer.name }}</bdi></strong>
        <span><bdi>{{ listed([data.customer.country === 'IR' ? '' : countryName(data.customer.country, language), pick(data.customer.province), data.customer.city]) }}</bdi></span>
        <span><bdi>{{ data.customer.address }}</bdi></span>
        <span v-if="data.customer.postalCode">{{ t('panel.orders.postalCode', { code: data.customer.postalCode }) }}</span>
        <span>{{ t('panel.field.phone') }}: <bdi dir="ltr">{{ phoneText(data.phone) }}</bdi></span>
      </section>
      <table>
        <thead>
          <tr>
            <th>{{ t('panel.orders.slip.item') }}</th>
            <th>{{ t('panel.orders.slip.quantity') }}</th>
            <th><span class="visually-hidden">{{ t('panel.orders.slip.packed') }}</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in data.order.items"
            :key="item.variant"
          >
            <td>
              <bdi>{{ pick(item.title) }}</bdi>
              <small v-if="item.options.length || item.sku"><bdi>{{ [listed(item.options.map(option => pick(option.label))), item.sku].filter(Boolean).join(' · ') }}</bdi></small>
            </td>
            <td>{{ count(item.quantity) }}</td>
            <td><span class="box" /></td>
          </tr>
        </tbody>
      </table>
      <p v-if="data.order.paymentState === 'on-delivery'">
        <strong>{{ t('panel.orders.slip.collect', { amount: rials(data.order.total) }) }}</strong>
      </p>
      <p v-if="data.order.delivery.collect">
        {{ t('panel.orders.slip.carrier', { name: pick(data.order.delivery.name) }) }}
      </p>
      <p v-if="data.customer.note">
        {{ t('panel.orders.customer.note') }} <bdi>{{ data.customer.note }}</bdi>
      </p>
      <footer>
        <bdi v-if="pick(contact.address)">{{ pick(contact.address) }}</bdi>
        <bdi
          v-if="contact.phone"
          dir="ltr"
        >{{ contact.phone }}</bdi>
        <bdi v-if="pick(contact.hours)">{{ pick(contact.hours) }}</bdi>
        <bdi
          v-for="item in socialLinks(contact.social)"
          :key="item.id"
          dir="ltr"
        >{{ shortAddress(item.href) }}</bdi>
      </footer>
    </article>
  </div>
</template>

<style scoped>
/* Paper is white, also when the panel is dark. */
.slip {
  display: grid;
  gap: 1.25rem;
  max-inline-size: 44rem;
  padding: 1.5rem;
  border: 1px solid;
  color-scheme: light;
  background: Canvas;
  color: CanvasText;
  overflow-wrap: anywhere;
}
.slip header, footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.5rem 1rem; }
.slip header { padding-block-end: 0.75rem; border-block-end: 2px solid; }
.cancelled { margin: 0; padding: 0.75rem 1rem; border: 4px double; font-size: 1.25rem; }
.cancelled strong { display: block; font-size: 1.75rem; }
.receiver { display: grid; gap: 0.25rem; font-size: 1.125rem; }
table { inline-size: 100%; border-collapse: collapse; }
th, td { padding: 0.5rem 0.25rem; border-block-end: 1px solid; text-align: start; vertical-align: top; }
td small { display: block; }
.box { display: inline-block; inline-size: 1.25rem; block-size: 1.25rem; border: 1.5px solid; }
@media print {
  .screen-only.screen-only { display: none; }
  .slip { max-inline-size: none; padding: 0; border: 0; }
}
</style>
