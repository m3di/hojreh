<script setup lang="ts">
import { readOrderNumber } from '#shared/orders'
import { normalizePhone } from '#shared/contact'
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const { number } = useOrderText()
const route = useRoute()
const operation = useOperation()
const can = useCan()
useHead({ title: () => t('panel.orders.title') })

const WAITING = ['attention', 'transfer', 'sending'] as const
const TABS = [...WAITING, 'open', 'all'] as const
type Tab = typeof TABS[number]
type Row = Serialized<OperationOutput<'orders.list'>>['orders'][number]
const wanted = computed(() => TABS.find(tab => tab === route.query.show))
const read = (tab: Tab, before?: string) => operation('orders.list', { waiting: tab === 'all' ? undefined : tab, before, limit: 30 })

const { data, error, refresh } = await useAsyncData('panel-orders', async () => {
  const counts = await operation('orders.count-waiting', {})
  // Without a choice, what waits for somebody comes first.
  const tab = wanted.value ?? WAITING.find(name => counts[name] > 0) ?? 'all'
  return { counts, tab, page: await read(tab) }
}, { watch: [wanted], deep: false })

/** What is still open at the bank asks for nothing, so its tab is only there when there is any. */
const tabs = computed(() => TABS.filter(tab => tab !== 'open' || data.value?.tab === tab || data.value?.counts.open))
const menu = useWaitingOrders()
onMounted(() => watchEffect(() => { if (data.value) menu.value = data.value.counts }))

const extra = shallowRef<Row[]>([])
const next = ref(data.value?.page.next ?? null)
watch(data, (value) => {
  extra.value = []
  next.value = value?.page.next ?? null
})
const rows = computed(() => [...data.value?.page.orders ?? [], ...extra.value])
const { busy, problem, act } = useAction()
const more = () => act(async () => {
  const page = await read(data.value!.tab, next.value!)
  extra.value = [...extra.value, ...page.orders]
  next.value = page.next
})

// A phone number is about a person, so it never goes into the address, where it would stay in the history. Coming back finds it here.
const query = useState('orders-query', () => '')
const found = useState<{ text: string, orders: Omit<Row, 'payment' | 'pieces'>[] } | null>('orders-found', () => null)
const searching = useAction()
const search = () => searching.act(async () => {
  const text = query.value.trim()
  found.value = null
  if (!text) return
  const order = readOrderNumber(text)
  if (order) {
    await operation('orders.get', { order })
    return void await navigateTo(`/panel/orders/${order}`)
  }
  if (!can('customers.read') || !normalizePhone(text)) throw new NotAnOrder()
  found.value = { text, orders: (await operation('orders.find-by-phone', { phone: text })).orders }
})
class NotAnOrder extends Error {
  data = { error: { code: 'invalid_input', message: '', details: { reason: can('customers.read') ? 'not_order_or_phone' : 'not_order_number' } } }
}
function stopSearch() {
  query.value = ''
  found.value = null
  searching.problem.value = null
}
</script>

<template>
  <div class="stack-wide">
    <PanelHeader :title="t('panel.orders.title')" />
    <div>
      <form
        class="row"
        role="search"
        @submit.prevent="search"
      >
        <input
          v-model="query"
          class="grow"
          type="search"
          maxlength="60"
          autocomplete="off"
          :aria-label="t(can('customers.read') ? 'panel.orders.search' : 'panel.orders.search.number')"
          :placeholder="t(can('customers.read') ? 'panel.orders.search' : 'panel.orders.search.number')"
          @search="query.trim() || stopSearch()"
        >
        <button
          class="button button-quiet"
          :disabled="searching.busy.value"
        >
          <PanelIcon name="search" />{{ t('panel.search') }}
        </button>
      </form>
      <FormError :message="searching.problem.value" />
    </div>

    <section
      v-if="found"
      class="stack"
    >
      <div class="row">
        <h2 class="grow">
          {{ t('panel.orders.found', { text: found.text }) }}
        </h2>
        <button
          class="button button-quiet"
          type="button"
          @click="stopSearch"
        >
          {{ t('panel.orders.found.close') }}
        </button>
      </div>
      <p
        v-if="!found.orders.length"
        class="card"
      >
        {{ t('panel.orders.found.none') }}
      </p>
      <ul
        v-else
        class="list card"
      >
        <li
          v-for="order in found.orders"
          :key="order.number"
        >
          <PanelOrderRow :order="order" />
        </li>
      </ul>
    </section>

    <template v-else>
      <PanelFailed
        v-if="error || !data"
        :error="error"
        @retry="refresh()"
      />
      <template v-else>
        <NuxtLink
          v-if="data.counts.unknownPayments"
          to="/panel/unknown-payments"
          class="note note-warning row alert"
        >
          <PanelIcon name="warning" />
          <span class="grow">{{ t('panel.unknown.count', { count: data.counts.unknownPayments }) }}</span>
          <PanelIcon name="next" />
        </NuxtLink>
        <nav
          class="tabs"
          :aria-label="t('panel.orders.tabs')"
        >
          <NuxtLink
            v-for="tab in tabs"
            :key="tab"
            :to="{ query: { show: tab } }"
            replace
            :aria-current="data.tab === tab ? 'page' : undefined"
          >
            {{ t(`panel.orders.tab.${tab}`) }}
            <span
              v-if="tab !== 'all' && data.counts[tab]"
              class="badge"
              :class="{ 'badge-bad': tab === 'attention', 'badge-brand': tab === 'transfer' || tab === 'sending' }"
            >{{ number(data.counts[tab]) }}</span>
          </NuxtLink>
        </nav>
        <p class="muted">
          {{ t(`panel.orders.tab.${data.tab}.text`) }}
        </p>
        <p
          v-if="!rows.length"
          class="card"
        >
          {{ t(`panel.orders.none.${data.tab}`) }}
        </p>
        <ul
          v-else
          class="list card"
        >
          <li
            v-for="order in rows"
            :key="order.number"
          >
            <PanelOrderRow :order="order" />
          </li>
        </ul>
        <FormError :message="problem" />
        <button
          v-if="next"
          class="button button-quiet"
          type="button"
          :disabled="busy"
          @click="more"
        >
          {{ t('panel.more') }}
        </button>
      </template>
    </template>
  </div>
</template>

<style scoped>
/* Two by two on a phone, so that none is out of sight. */
.tabs { display: grid; gap: 0.5rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (min-width: 40rem) { .tabs { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.tabs a {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-block-size: 48px;
  padding-inline: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface-raised);
  color: var(--color-text);
  text-align: center;
  text-decoration: none;
}
.tabs a[aria-current] { border-color: var(--color-primary); font-weight: 600; box-shadow: inset 0 0 0 1px var(--color-primary); }
.alert { min-block-size: 56px; font-weight: 600; text-decoration: none; }
</style>
