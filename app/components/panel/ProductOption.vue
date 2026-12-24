<script setup lang="ts">
/** One of the options of a product, by its name. The key it is stored by says nothing to a person. */
const model = defineModel<string | null>({ required: true })
const props = defineProps<{ field?: Record<string, unknown>, product: string }>()
const { t, pick } = useLanguage()
const operation = useOperation()
const { data } = useAsyncData(() => `panel-product-options-${props.product}`, () => props.product
  ? operation('catalog.get-product', { product: props.product }).then(({ options }) => options, () => [])
  : Promise.resolve([]), { deep: false })
const options = computed(() => (data.value ?? []).map(({ key, name }) => ({ key, name: pick(name) || key })))
/** Stored, but not of this product. The shop then chooses, and so says the list. */
const value = computed({ get: () => options.value.some(({ key }) => key === model.value) ? model.value : null, set: next => void (model.value = next) })
</script>

<template>
  <select
    v-bind="field"
    v-model="value"
  >
    <option :value="null">
      {{ t('panel.option.auto') }}
    </option>
    <option
      v-for="option in options"
      :key="option.key"
      :value="option.key"
    >
      {{ option.name }}
    </option>
  </select>
</template>
