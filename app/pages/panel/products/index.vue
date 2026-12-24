<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { OperationInput } from '~~/server/operations'
import type { ProductRow } from '~/composables/useProductRows'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, money, language } = useLanguage()
const route = useRoute()
const router = useRouter()
const shop = useShop()
const operation = useOperation()
const can = useCan()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.products.title') })

type Input = OperationInput<'catalog.list-products'>
const STATUSES = ['active', 'draft', 'archived'] as const
const STOCKS = ['out', 'low'] as const
const MISSING = ['title', 'description'] as const

/** The filters live in the address, so that going back to the list finds it as it was. */
const text = (name: string) => typeof route.query[name] === 'string' ? route.query[name] : ''
const oneOf = <Value extends string>(values: readonly Value[], value: string) => values.find(item => item === value)
const filters = computed<Input>(() => ({
  query: text('q') || undefined,
  status: oneOf(STATUSES, text('status')),
  category: /^C-\d+$/.test(text('category')) ? text('category') : undefined,
  stock: oneOf(STOCKS, text('stock')),
  missingLanguage: oneOf(shop.value.settings.languages.enabled, text('missing')),
  missingText: text('missing') ? oneOf(MISSING, text('part')) : undefined,
}))
const isFiltered = computed(() => Object.values(filters.value).some(Boolean))
const set = (name: string, value: string) => router.replace({ query: { ...route.query, [name]: value || undefined } })

const { data, error, status, refresh } = await useAsyncData('panel-products', () => operation('catalog.list-products', { ...filters.value, limit: 30 }),
  { watch: [filters], deep: false })

const extra = shallowRef<ProductRow[]>([])
const next = ref(data.value?.next ?? null)
watch(data, (value) => {
  extra.value = []
  next.value = value?.next ?? null
})
const rows = computed(() => [...data.value?.products ?? [], ...extra.value])
const more = () => act(async () => {
  const page = await operation('catalog.list-products', { ...filters.value, before: next.value!, limit: 30 })
  extra.value = [...extra.value, ...page.products]
  next.value = page.next
})

const query = ref(text('q'))
const chosen = ref<string[]>([])
const choosing = ref(false)
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
const missing = (row: ProductRow): Language[] => shop.value.settings.languages.enabled.filter(code => !row.title[code])
const priceText = ({ price: { from, to } }: ProductRow) => {
  const at = (amount: number) => money({ amount, currency: 'IRR' })
  return from === to ? at(from) : `${at(from)} – ${at(to)}`
}
</script>

<template>
  <div class="stack-wide">
    <PanelHeader :title="t('panel.products.title')">
      <template v-if="can('catalog.write')">
        <NuxtLink
          to="/panel/products/new"
          class="button"
        >
          <PanelIcon name="plus" />{{ t('panel.products.new') }}
        </NuxtLink>
        <NuxtLink
          to="/panel/products/prices"
          class="button button-quiet"
        >
          {{ t('panel.prices.title') }}
        </NuxtLink>
      </template>
    </PanelHeader>

    <div class="stack">
      <form
        class="row"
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
      <details :open="isFiltered || undefined">
        <summary>{{ t('panel.filters') }}</summary>
        <div class="columns">
          <label class="field">
            <span class="field-label">{{ t('panel.field.status') }}</span>
            <select
              :value="filters.status ?? ''"
              @change="set('status', ($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('panel.all') }}</option>
              <option
                v-for="value in STATUSES"
                :key="value"
                :value="value"
              >{{ t(`panel.option.status.${value}`) }}</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">{{ t('panel.field.category') }}</span>
            <PanelCategoryInput
              :model-value="filters.category"
              :empty-label="t('panel.all')"
              @update:model-value="set('category', $event ?? '')"
            />
          </label>
          <label class="field">
            <span class="field-label">{{ t('panel.field.stock') }}</span>
            <select
              :value="filters.stock ?? ''"
              @change="set('stock', ($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('panel.all') }}</option>
              <option
                v-for="value in STOCKS"
                :key="value"
                :value="value"
              >{{ t(`panel.stock.filter.${value}`) }}</option>
            </select>
          </label>
          <label
            v-if="shop.settings.languages.enabled.length > 1"
            class="field"
          >
            <span class="field-label">{{ t('panel.products.missing') }}</span>
            <select
              :value="filters.missingLanguage ?? ''"
              @change="set('missing', ($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('panel.all') }}</option>
              <option
                v-for="code in shop.settings.languages.enabled"
                :key="code"
                :value="code"
              >{{ t('panel.products.missing.in', { language: LANGUAGES[code].name }) }}</option>
            </select>
          </label>
          <label
            v-if="filters.missingLanguage"
            class="field"
          >
            <span class="field-label">{{ t('panel.products.missing.part') }}</span>
            <select
              :value="filters.missingText ?? ''"
              @change="set('part', ($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ t('panel.products.missing.any') }}</option>
              <option
                v-for="value in MISSING"
                :key="value"
                :value="value"
              >{{ t(`panel.field.${value}`) }}</option>
            </select>
          </label>
        </div>
      </details>
    </div>

    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <div class="row">
        <p
          class="muted grow"
          role="status"
        >
          {{ t('panel.products.count', { count: data.total }) }}
        </p>
        <button
          v-if="rows.length && can('catalog.write')"
          class="button-link"
          type="button"
          @click="choosing = !choosing; chosen = []"
        >
          {{ t(choosing ? 'panel.cancel' : 'panel.products.choose') }}
        </button>
        <NuxtLink
          v-if="chosen.length"
          class="button button-quiet"
          :to="{ path: '/panel/products/prices', query: { products: chosen.join(',') } }"
        >
          {{ t('panel.prices.chosen', { count: chosen.length }) }}
        </NuxtLink>
      </div>
      <div
        v-if="!rows.length"
        class="card"
      >
        <p>{{ t(isFiltered ? 'panel.products.none' : 'panel.products.empty') }}</p>
      </div>
      <ul
        v-else
        class="list card rows"
        :class="{ dim: status === 'pending' }"
      >
        <li
          v-for="row in rows"
          :key="row.ref"
          class="line"
        >
          <label
            v-if="choosing"
            class="check"
          >
            <input
              v-model="chosen"
              type="checkbox"
              :value="row.ref"
              :aria-label="pick(row.title)"
            >
          </label>
          <NuxtLink
            :to="`/panel/products/${row.ref}`"
            class="item"
          >
            <PanelThumb :item="row.image" />
            <span class="item-text">
              <strong><bdi>{{ pick(row.title) }}</bdi></strong>
              <small><bdi>{{ priceText(row) }}</bdi> · <bdi>{{ row.ref }}</bdi></small>
              <span class="row badges">
                <span
                  class="badge"
                  :class="{ 'badge-good': row.status === 'active' }"
                >{{ t(`panel.option.status.${row.status}`) }}</span>
                <span
                  class="badge"
                  :class="{ 'badge-bad': row.stock <= row.held }"
                >{{ row.stock <= row.held ? t('panel.stock.filter.out') : t(row.held ? 'panel.stock.free' : 'panel.products.stock', { count: number(row.stock - row.held) }) }}</span>
                <span
                  v-for="code in missing(row)"
                  :key="code"
                  class="badge badge-bad"
                >{{ t('panel.products.missing.in', { language: LANGUAGES[code].name }) }}</span>
              </span>
            </span>
            <PanelIcon name="next" />
          </NuxtLink>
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
  </div>
</template>

<style scoped>
.line { display: flex; align-items: center; gap: 0.75rem; }
.item { flex: 1; min-inline-size: 0; }
.panel .badges { gap: 0.25rem 0.5rem; margin-block-start: 0.25rem; }
.dim { opacity: 0.5; }
</style>
