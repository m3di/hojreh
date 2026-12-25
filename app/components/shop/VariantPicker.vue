<script setup lang="ts">
import type { ProductPageData } from '~/composables/useStorefront'

type Product = Extract<ProductPageData, { type: 'product' }>['product']

const props = defineProps<{ options: Product['options'], variants: Product['variants'] }>()
/** The variant on show. Every choice leads to one that exists. */
const chosen = defineModel<string | undefined>({ required: true })
const { t } = useLanguage()
const group = useId()
const current = computed(() => props.variants.find(variant => variant.ref === chosen.value))

/** The variant with this value that keeps most of the other choices, rather one that is in stock. */
function best(option: string, value: string) {
  const fit = (variant: Product['variants'][number]) =>
    Object.entries(current.value?.options ?? {}).filter(([key, own]) => key !== option && variant.options[key] === own).length * 2
    + Number(variant.availability !== 'out')
  return props.variants.filter(variant => variant.options[option] === value)
    .reduce<Product['variants'][number] | undefined>((found, variant) => found && fit(found) >= fit(variant) ? found : variant, undefined)
}
const soldOut = (option: string, value: string) => best(option, value)?.availability === 'out'
</script>

<template>
  <div>
    <fieldset
      v-for="option in options"
      :key="option.key"
    >
      <legend>
        {{ option.name }}: <b>{{ option.values.find(value => value.key === current?.options[option.key])?.label }}</b>
      </legend>
      <label
        v-for="value in option.values"
        :key="value.key"
        :class="{ out: soldOut(option.key, value.key) }"
      >
        <input
          type="radio"
          :name="`${group}-${option.key}`"
          :value="value.key"
          :checked="current?.options[option.key] === value.key"
          @change="chosen = best(option.key, value.key)?.ref"
        >
        <span
          v-if="value.swatch"
          class="swatch"
          :style="{ background: value.swatch }"
        />
        <span class="name">{{ value.label }}</span>
        <span
          v-if="soldOut(option.key, value.key)"
          class="visually-hidden"
        >({{ t('shop.stock.out') }})</span>
      </label>
    </fieldset>
  </div>
</template>

<style scoped>
fieldset { display: flex; flex-wrap: wrap; gap: 0.6rem; margin: 0 0 1.25rem; padding: 0; border: 0; }
legend { margin-block-end: 0.5rem; }
label { position: relative; display: inline-flex; align-items: center; gap: 0.5rem; min-block-size: 44px; padding-inline: 0.9rem; border: 2px solid var(--color-border); border-radius: var(--button-radius); cursor: pointer; transition: transform 150ms; }
label:active { transform: scale(0.96); }
input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
label:has(:checked) { border-color: var(--color-text); }
label:has(:focus-visible) { outline: 2px solid var(--color-focus); outline-offset: 3px; }
.swatch { inline-size: 1.4rem; block-size: 1.4rem; border: 1px solid var(--color-border-control); border-radius: 50%; }
.out .name { color: var(--color-text-muted); text-decoration: line-through; }
.out .swatch { opacity: 0.5; }
</style>
