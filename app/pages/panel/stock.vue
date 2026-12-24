<script setup lang="ts">
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { saveCounts } from '~/forms/count'
import type { Counted } from '~/forms/count'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, language } = useLanguage()
const route = useRoute()
const router = useRouter()
const operation = useOperation()
const can = useCan()
const { done } = useToast()
useHead({ title: () => t('panel.stock.title') })

const text = (name: string) => typeof route.query[name] === 'string' ? route.query[name] : ''
const STOCKS = ['low', 'out'] as const
const filters = computed<OperationInput<'catalog.list-stock'>>(() => ({
  query: text('q') || undefined, stock: STOCKS.find(value => value === text('stock')),
}))
const set = (name: string, value: string) => router.replace({ query: { ...route.query, [name]: value || undefined } })
const query = ref(text('q'))

const { data, error, refresh } = await useAsyncData('panel-stock', () => operation('catalog.list-stock', { ...filters.value, limit: 30 }), { watch: [filters], deep: false })
type Row = Serialized<OperationOutput<'catalog.list-stock'>>['products'][number]
type Variant = Row['variants'][number]
const rows = shallowRef<Row[]>(data.value?.products ?? [])
const next = ref(data.value?.next ?? null)
/** Newer numbers than those in the list. */
const stock = ref<Record<string, number>>({})
watch(data, (value) => {
  rows.value = value?.products ?? []
  next.value = value?.next ?? null
  stock.value = {}
})
const loading = useAction()
const more = () => loading.act(async () => {
  const page = await operation('catalog.list-stock', { ...filters.value, before: next.value!, limit: 30 })
  rows.value = [...rows.value, ...page.products]
  next.value = page.next
})

const stockOf = (variant: Variant) => stock.value[variant.ref] ?? variant.stock
const setStock = (ref: string, count: number) => void (stock.value = { ...stock.value, [ref]: count })
const optionsText = (row: Row, variant: Variant) => row.options.map(option =>
  pick(option.values.find(value => value.key === variant.options[option.key])?.label ?? {})).filter(Boolean).join('، ')
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
const badge = (count: number) => count === 0 ? 'badge-bad' : count <= (data.value?.lowAt ?? 3) ? 'badge-brand' : ''

const adjusting = shallowRef<{ row: Row, variant: Variant } | null>(null)
const isAdjusting = computed({ get: () => adjusting.value !== null, set: value => void (value || (adjusting.value = null)) })

// Counting: numbers are typed beside many things and saved together, also those that a search or filter hides again.
const counting = ref(false)
const counted = ref<Record<string, Omit<Counted, 'value'> & { value: number | null }>>({})
const problems = ref<Record<string, Problem>>({})
const saving = useAction()
const typed = computed(() => Object.values(counted.value).filter((item): item is Counted => item.value !== null))
useUnsaved(() => counting.value && typed.value.length > 0)
function stopCounting() {
  counting.value = false
  counted.value = {}
  problems.value = {}
}
const nameOf = (row: Row, variant: Variant) => [pick(row.title), optionsText(row, variant)].filter(Boolean).join('، ')
function count(row: Row, variant: Variant, value: number | null) {
  counted.value = { ...counted.value, [variant.ref]: { variant: variant.ref, name: nameOf(row, variant), expected: stockOf(variant), value } }
}
const isShown = (ref: string) => rows.value.some(row => row.variants.some(variant => variant.ref === ref))
const hidden = computed(() => typed.value.filter(({ variant }) => !isShown(variant)))
const save = () => saving.act(async () => {
  problems.value = Object.fromEntries(typed.value.filter(({ value }) => !Number.isInteger(value) || value < 0).map(({ variant }) => [variant, { key: 'errors.issue.not_count' as const }]))
  if (Object.keys(problems.value).length) {
    await showFirstProblem()
    throw new FieldsNeedCare()
  }
  const total = typed.value.length
  try {
    await saveCounts(typed.value, items => operation('catalog.count-stock', { items }), (variants) => {
      const { ...rest } = counted.value
      for (const item of variants) {
        setStock(item.variant, item.stock)
        const own = rest[item.variant]
        if (own && own.value !== item.stock) rest[item.variant] = { ...own, expected: item.stock }
        else Reflect.deleteProperty(rest, item.variant)
      }
      counted.value = rest
    })
    done('panel.stock.counted.saved', { count: total })
    if (!typed.value.length) stopCounting()
  }
  catch (failure) {
    const { details } = apiFailure(failure)
    // Somebody sold or received this one meanwhile. Its new number appears, and nothing else that was typed is lost.
    if (details?.reason === 'stock_changed') {
      const [variant, now] = [String(details.variant), Number(details.stock)]
      setStock(variant, now)
      const item = counted.value[variant]
      if (item) counted.value = { ...counted.value, [variant]: { ...item, expected: now } }
      problems.value = { [variant]: describeFailure(failure) }
      await showFirstProblem()
    }
    throw failure
  }
})
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.stock.title')"
      :text="t(counting ? 'panel.stock.counting.text' : 'panel.stock.intro')"
    >
      <button
        v-if="can('catalog.write') && (rows.length || counting)"
        class="button button-quiet"
        type="button"
        @click="counting ? stopCounting() : counting = true"
      >
        {{ t(counting ? 'panel.cancel' : 'panel.stock.counting') }}
      </button>
    </PanelHeader>
    <div class="row">
      <form
        class="row grow"
        role="search"
        @submit.prevent="set('q', query.trim())"
      >
        <input
          v-model="query"
          class="grow"
          type="search"
          maxlength="200"
          :aria-label="t('panel.products.search')"
          :placeholder="t('panel.products.search')"
          @search="set('q', query.trim())"
        >
        <button class="button button-quiet">
          <PanelIcon name="search" />{{ t('panel.search') }}
        </button>
      </form>
      <label class="filter">
        <span class="visually-hidden">{{ t('panel.field.stock') }}</span>
        <select
          :value="filters.stock ?? ''"
          @change="set('stock', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ t('panel.stock.filter.all') }}</option>
          <option
            v-for="value in STOCKS"
            :key="value"
            :value="value"
          >{{ t(`panel.stock.filter.${value}`) }}</option>
        </select>
      </label>
    </div>

    <PanelFailed
      v-if="(error || !data) && !counting"
      :error="error"
      @retry="refresh()"
    />
    <form
      v-else
      class="stack"
      novalidate
      @submit.prevent="save"
    >
      <p
        v-if="!rows.length"
        class="card"
      >
        {{ t('panel.stock.none') }}
      </p>
      <section
        v-for="row in rows"
        :key="row.ref"
        class="card product"
      >
        <div class="row">
          <PanelThumb :item="row.image" />
          <strong class="grow"><NuxtLink :to="`/panel/products/${row.ref}`"><bdi>{{ pick(row.title) }}</bdi></NuxtLink></strong>
        </div>
        <ul class="list">
          <li
            v-for="variant in row.variants"
            :key="variant.ref"
            class="variant"
          >
            <span class="item-text">
              <bdi>{{ optionsText(row, variant) || t('panel.stock.single') }}</bdi>
              <small v-if="variant.sku"><bdi>{{ variant.sku }}</bdi></small>
            </span>
            <span
              class="badge count"
              :class="badge(stockOf(variant))"
            >{{ t('panel.stock.now', { count: number(stockOf(variant)) }) }}</span>
            <PanelField
              v-if="counting"
              v-slot="{ field }"
              class="counted"
              :label="t('panel.stock.counted')"
              :problem="problems[variant.ref]"
            >
              <PanelNumberInput
                :model-value="counted[variant.ref]?.value ?? null"
                v-bind="field"
                @update:model-value="count(row, variant, $event)"
              />
            </PanelField>
            <button
              v-else
              class="button button-quiet"
              type="button"
              :aria-label="`${t(can('catalog.write') ? 'panel.stock.change' : 'panel.stock.history')}: ${nameOf(row, variant)}`"
              @click="adjusting = { row, variant }"
            >
              {{ t(can('catalog.write') ? 'panel.stock.change' : 'panel.stock.history') }}
            </button>
          </li>
        </ul>
      </section>
      <FormError :message="loading.problem.value" />
      <button
        v-if="next"
        class="button button-quiet"
        type="button"
        :disabled="loading.busy.value"
        @click="more"
      >
        {{ t('panel.more') }}
      </button>
      <section
        v-if="counting && hidden.length"
        class="card"
      >
        <h2>{{ t('panel.stock.counted.hidden') }}</h2>
        <ul class="list">
          <li
            v-for="item in hidden"
            :key="item.variant"
            class="variant"
          >
            <span class="item-text"><bdi>{{ item.name }}</bdi></span>
            <span class="badge count">{{ t('panel.stock.now', { count: number(stock[item.variant] ?? item.expected) }) }}</span>
            <PanelField
              v-slot="{ field }"
              class="counted"
              :label="t('panel.stock.counted')"
              :problem="problems[item.variant]"
            >
              <PanelNumberInput
                :model-value="item.value"
                v-bind="field"
                @update:model-value="counted = { ...counted, [item.variant]: { ...item, value: $event } }"
              />
            </PanelField>
          </li>
        </ul>
      </section>
      <PanelSaveBar
        v-if="counting"
        :dirty="typed.length > 0"
        :busy="saving.busy.value"
        :problem="saving.problem.value"
        :label="t('panel.stock.counting.save', { count: typed.length })"
        @discard="stopCounting"
      />
    </form>
    <PanelStockDialog
      v-if="adjusting"
      v-model="isAdjusting"
      :variant="adjusting.variant.ref"
      :name="nameOf(adjusting.row, adjusting.variant)"
      :stock="stockOf(adjusting.variant)"
      @changed="setStock"
    />
  </div>
</template>

<style scoped>
.product a { display: flex; align-items: center; min-block-size: 44px; }
.panel .product { gap: 0.5rem; }
.variant { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; padding-block: 0.5rem; }
.panel .variant .item-text { flex: 1 1 7rem; }
.counted { flex: 0 1 9rem; }
.filter { flex: 0 1 12rem; }
</style>
