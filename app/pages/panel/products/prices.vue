<script setup lang="ts">
import { moneyInputText, moneyUnitName } from '#shared/money'
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

definePageMeta({ layout: 'panel', middleware: 'staff' })

/** Many prices at once: say what should happen, look at the result, and only then change anything. */
const { t, pick, money, language } = useLanguage()
const route = useRoute()
const operation = useOperation()
const shop = useShop()
const { done } = useToast()
const { confirm } = useConfirm()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.prices.title') })

const listed = String(route.query.products ?? '').split(',').filter(ref => /^P-\d+$/.test(ref))
const ROUNDINGS = [1000, 5000, 10_000, 50_000, 100_000, 500_000]

const form = reactive({
  category: null as string | null,
  direction: 'lower' as 'lower' | 'raise',
  unit: 'percent' as 'percent' | 'amount',
  percent: null as number | null,
  amount: null as number | null,
  roundTo: 10_000,
  crossOut: true,
})
const value = computed(() => form.unit === 'percent' ? form.percent : form.amount)
const isReady = computed(() => value.value !== null && value.value > 0 && (listed.length > 0 || form.category !== null)
  && (form.unit === 'amount' || value.value <= (form.direction === 'lower' ? 90 : 900)))

const input = computed<OperationInput<'catalog.change-prices'>>(() => {
  const signed = (form.direction === 'lower' ? -1 : 1) * (value.value ?? 0)
  return {
    ...listed.length ? { products: listed } : { category: form.category! },
    change: { type: form.unit, value: signed },
    roundTo: form.roundTo,
    crossOutOldPrice: form.direction === 'lower' && form.crossOut,
  }
})

type Preview = Serialized<OperationOutput<'catalog.preview-prices'>>
const preview = shallowRef<Preview | null>(null)
// What was looked at must be what is done.
watch(input, () => void (preview.value = null))

const look = () => act(async () => {
  // Shows the prices as they are now. What is confirmed after that is meant anew.
  operation.forget()
  preview.value = await operation('catalog.preview-prices', input.value)
})
async function change() {
  const count = (preview.value?.lowered ?? 0) + (preview.value?.raised ?? 0)
  if (!await confirm({
    title: { key: 'panel.prices.confirm.title', values: { count } },
    lines: [{ key: 'panel.prices.confirm.text' }],
    confirm: 'panel.prices.confirm',
  })) return
  const isDone = await act(async () => {
    const result = await operation('catalog.change-prices', input.value)
    done('panel.prices.done', { count: result.lowered + result.raised })
  })
  if (isDone) await navigateTo('/panel/products')
}
const at = (amount: number) => money({ amount, currency: 'IRR' })
const number = (amount: number) => new Intl.NumberFormat(language.value).format(amount)
const rounding = (amount: number) => `${moneyInputText(amount, { language: language.value, unit: shop.value.settings.currency.display })} ${moneyUnitName(shop.value.settings.currency.display, language.value)}`
const moved = computed(() => (preview.value?.lowered ?? 0) + (preview.value?.raised ?? 0))
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.prices.title')"
      :text="t('panel.prices.intro')"
      :back="{ to: '/panel/products', label: t('panel.products.title') }"
    />
    <form
      class="card"
      novalidate
      @submit.prevent="look"
    >
      <p v-if="listed.length">
        <strong>{{ t('panel.prices.for', { count: listed.length }) }}</strong>
      </p>
      <PanelField
        v-else
        v-slot="{ field }"
        :label="t('panel.prices.category')"
        :hint="t('panel.prices.category.hint')"
      >
        <PanelCategoryInput
          v-model="form.category"
          :field="field"
          :empty-label="t('panel.link.choose')"
        />
      </PanelField>
      <PanelChoice
        v-model="form.direction"
        :label="t('panel.prices.direction')"
        :options="(['lower', 'raise'] as const).map(key => ({ value: key, label: t(`panel.prices.${key}`) }))"
      />
      <PanelChoice
        v-model="form.unit"
        :label="t('panel.prices.unit')"
        :options="(['percent', 'amount'] as const).map(key => ({ value: key, label: t(`panel.prices.${key}`) }))"
      />
      <PanelField
        v-if="form.unit === 'percent'"
        v-slot="{ field }"
        :label="t('panel.prices.percent.value')"
      >
        <PanelNumberInput
          v-model="form.percent"
          v-bind="field"
          decimals
        />
      </PanelField>
      <PanelField
        v-else
        v-slot="{ field }"
        :label="t('panel.prices.amount.value')"
      >
        <PanelMoneyInput
          v-model="form.amount"
          v-bind="field"
        />
      </PanelField>
      <PanelField
        v-slot="{ field }"
        :label="t('panel.prices.round')"
        :hint="t('panel.prices.round.hint')"
      >
        <select
          v-bind="field"
          v-model="form.roundTo"
        >
          <option
            v-for="amount in ROUNDINGS"
            :key="amount"
            :value="amount"
          >
            {{ rounding(amount) }}
          </option>
        </select>
      </PanelField>
      <PanelToggle
        v-if="form.direction === 'lower'"
        v-model="form.crossOut"
        :label="t('panel.prices.crossOut')"
        :hint="t('panel.prices.crossOut.hint')"
      />
      <FormError :message="problem" />
      <button
        class="button"
        :class="{ 'button-quiet': preview }"
        :disabled="busy || !isReady"
      >
        {{ t('panel.prices.look') }}
      </button>
    </form>

    <section
      v-if="preview"
      class="card"
      aria-live="polite"
    >
      <h2>{{ t('panel.prices.result') }}</h2>
      <p>
        {{ t('panel.prices.result.count', { changed: moved, all: preview.variants }) }}
        <template v-if="preview.unchanged">
          {{ t('panel.prices.result.unchanged', { count: preview.unchanged }) }}
        </template>
      </p>
      <ul class="list">
        <li
          v-for="product in preview.examples"
          :key="product.ref"
          class="example"
        >
          <strong><bdi>{{ pick(product.title) }}</bdi></strong>
          <span
            v-for="variant in product.variants"
            :key="variant.ref"
            class="prices"
          >
            <span class="old"><span class="visually-hidden">{{ t('panel.changes.before') }}</span> <bdi>{{ at(variant.before.price) }}</bdi></span>
            <PanelIcon name="next" />
            <span><span class="visually-hidden">{{ t('panel.changes.after') }}</span> <bdi>{{ at(variant.after.price) }}</bdi></span>
          </span>
        </li>
      </ul>
      <p
        v-if="preview.products > preview.examples.length"
        class="muted"
      >
        {{ t('panel.prices.result.more', { count: number(preview.products - preview.examples.length) }) }}
      </p>
      <button
        class="button"
        type="button"
        :disabled="busy || !moved"
        @click="change"
      >
        {{ t('panel.prices.change', { count: moved }) }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.example { display: grid; gap: 0.25rem; padding-block: 0.625rem; }
.prices { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.old { color: var(--color-text-muted); }
</style>
