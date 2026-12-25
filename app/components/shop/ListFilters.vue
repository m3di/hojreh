<script setup lang="ts">
import { normalizeDigits } from '#shared/digits'
import { countFilters, LIST_SORTS } from '#shared/list-query'
import type { ListQuery, ListSort } from '#shared/list-query'
import { moneyUnitName, parseMoney } from '#shared/money'
import type { Facets } from '~~/server/operations/catalog/listing'

const props = defineProps<{
  filters: ListQuery
  facets: Facets | null
  total: number
  /** What the list is sorted by when the visitor has not chosen: search results by how well they fit. */
  search?: boolean
}>()
const emit = defineEmits<{ change: [next: Partial<ListQuery>] }>()

const shop = useShop()
const { t, language, money } = useLanguage()
const drawer = useTemplateRef('drawer')
const unit = computed(() => shop.value.settings.currency.display)
const active = computed(() => countFilters(props.filters))
const isOn = (option: string, value: string) => props.filters.options[option]?.includes(value) ?? false

function toggle(option: string, value: string) {
  const current = props.filters.options[option] ?? []
  const next = current.includes(value) ? current.filter(item => item !== value) : [...current, value]
  const { [option]: _, ...others } = props.filters.options
  emit('change', { options: next.length ? { ...others, [option]: next } : others })
}

/** In the unit that prices are shown in, whatever the digits. */
const shownAmount = (amount?: number) => amount === undefined ? '' : String(unit.value === 'toman' ? Math.round(amount / 10) : amount)
function setPrice(end: 'minPrice' | 'maxPrice', event: Event) {
  const field = event.target as HTMLInputElement
  const amount = parseMoney(normalizeDigits(field.value), unit.value)?.amount
  if (amount === undefined) field.value = shownAmount(props.filters[end])
  emit('change', { [end]: amount })
}

/** Each filter that is on, to take it off with one tap. */
const chips = computed(() => {
  const { available, minPrice, maxPrice, options } = props.filters
  const label = (option: string, value: string) =>
    props.facets?.options.find(item => item.key === option)?.values.find(item => item.key === value)?.label ?? value
  return [
    ...available ? [{ key: 'available', text: t('shop.filter.available'), off: { available: false } }] : [],
    ...minPrice === undefined ? [] : [{ key: 'min', text: t('shop.filter.above', { price: money({ amount: minPrice, currency: 'IRR' }) }), off: { minPrice: undefined } }],
    ...maxPrice === undefined ? [] : [{ key: 'max', text: t('shop.filter.below', { price: money({ amount: maxPrice, currency: 'IRR' }) }), off: { maxPrice: undefined } }],
    ...Object.entries(options).flatMap(([option, values]) => values.map(value => ({ key: `${option}.${value}`, text: label(option, value), off: null, option, value }))),
  ]
})
const opener = useTemplateRef('opener')
const row = useTemplateRef('row')
/** The button that was pressed goes away with its filter: the focus moves to the next one, or to the button for filters. */
function focusAfter(index: number) {
  const stop = watch(chips, (left) => {
    stop()
    const next = left.length ? row.value?.querySelectorAll<HTMLElement>('.chip')[Math.min(index, left.length - 1)] : null
    ;(next ?? opener.value)?.focus()
  }, { flush: 'post' })
}
function remove(chip: typeof chips.value[number], index: number) {
  focusAfter(index)
  if (chip.off) emit('change', chip.off)
  else if ('option' in chip) toggle(chip.option, chip.value)
}
function clear() {
  focusAfter(0)
  emit('change', { available: false, minPrice: undefined, maxPrice: undefined, options: {} })
}
const sortBy = (event: Event) => emit('change', { sort: (event.target as HTMLSelectElement).value as ListSort || undefined })
</script>

<template>
  <div class="tools">
    <button
      ref="opener"
      class="chip"
      type="button"
      aria-haspopup="dialog"
      @click="drawer?.open()"
    >
      <ShopIcon name="filter" />
      {{ active ? t('shop.filter.active', { count: active }) : t('shop.filter') }}
    </button>
    <label class="chip sort">
      <span class="visually-hidden">{{ t('shop.sort') }}</span>
      <select
        :value="filters.sort ?? (search ? '' : 'newest')"
        @change="sortBy"
      >
        <option
          v-if="search"
          value=""
        >{{ t('shop.sort.relevance') }}</option>
        <option
          v-for="sort in LIST_SORTS"
          :key="sort"
          :value="sort"
        >{{ t(`shop.sort.${sort}`) }}</option>
      </select>
    </label>
    <span
      class="total"
      role="status"
    >{{ t('shop.products.count', { count: total }) }}</span>
  </div>
  <div
    v-if="chips.length"
    ref="row"
    class="active"
  >
    <button
      v-for="(chip, index) in chips"
      :key="chip.key"
      class="chip"
      type="button"
      :aria-label="t('shop.filter.remove', { name: chip.text })"
      @click="remove(chip, index)"
    >
      {{ chip.text }}<ShopIcon name="close" />
    </button>
    <button
      class="clear"
      type="button"
      @click="clear"
    >
      {{ t('shop.filter.clear') }}
    </button>
  </div>

  <SideDrawer
    ref="drawer"
    side="end"
    :title="t('shop.filter')"
  >
    <label class="choice">
      <input
        type="checkbox"
        :checked="filters.available"
        @change="emit('change', { available: !filters.available })"
      >
      <span>{{ t('shop.filter.available') }}</span>
    </label>
    <fieldset
      v-for="option in facets?.options ?? []"
      :key="option.key"
    >
      <legend>{{ option.name }}</legend>
      <label
        v-for="value in option.values"
        :key="value.key"
        class="choice"
      >
        <input
          type="checkbox"
          :checked="isOn(option.key, value.key)"
          @change="toggle(option.key, value.key)"
        >
        <span
          v-if="value.swatch"
          class="swatch"
          :style="{ background: value.swatch }"
        />
        <span>{{ value.label }}</span>
        <small>{{ t('shop.number', { count: value.products }) }}</small>
      </label>
    </fieldset>
    <fieldset v-if="facets?.price">
      <legend>{{ t('shop.price') }} ({{ moneyUnitName(unit, language) }})</legend>
      <div class="prices">
        <label class="field">
          <span>{{ t('shop.filter.min') }}</span>
          <input
            inputmode="numeric"
            dir="ltr"
            autocomplete="off"
            :value="shownAmount(filters.minPrice)"
            :placeholder="shownAmount(facets.price.min.amount)"
            @change="setPrice('minPrice', $event)"
          >
        </label>
        <label class="field">
          <span>{{ t('shop.filter.max') }}</span>
          <input
            inputmode="numeric"
            dir="ltr"
            autocomplete="off"
            :value="shownAmount(filters.maxPrice)"
            :placeholder="shownAmount(facets.price.max.amount)"
            @change="setPrice('maxPrice', $event)"
          >
        </label>
      </div>
    </fieldset>
    <template #foot>
      <button
        class="button show"
        type="button"
        @click="drawer?.close()"
      >
        {{ t('shop.filter.show', { count: total }) }}
      </button>
    </template>
  </SideDrawer>
</template>

<style scoped>
.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-block-end: var(--space); }
.sort { padding-inline: 0.25rem; }
.sort:has(:focus-visible) { outline: 2px solid var(--color-focus); outline-offset: 2px; }
.sort select { min-block-size: 42px; padding-inline: 0.75rem; border: 0; background: transparent; outline: none; cursor: pointer; }
.sort option { background: var(--color-surface-raised); color: var(--ink); }
.total { margin-inline-start: auto; color: var(--color-text-muted); font-size: 0.925rem; }
.active { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-block-end: var(--space); }
.active .icon { inline-size: 1rem; block-size: 1rem; }
.clear { min-block-size: 44px; padding-inline: 0.5rem; border: 0; background: none; color: var(--color-primary-text); text-decoration: underline; cursor: pointer; }
fieldset { margin: 0; padding: 0.75rem 0; border: 0; border-block-start: 1px solid var(--color-border); }
legend { float: inline-start; inline-size: 100%; font-weight: 700; }
legend + * { clear: both; }
.choice { display: flex; align-items: center; gap: 0.6rem; min-block-size: 44px; cursor: pointer; }
.choice input { inline-size: 1.2rem; block-size: 1.2rem; accent-color: var(--color-primary); }
.choice small { margin-inline-start: auto; color: var(--color-text-muted); }
.swatch { inline-size: 1.2rem; block-size: 1.2rem; border: 1px solid var(--color-border-control); border-radius: 50%; }
.prices { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
.prices .field { margin: 0; }
.prices input { inline-size: 100%; }
.show { inline-size: 100%; }
</style>
