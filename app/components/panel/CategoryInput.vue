<script setup lang="ts">
/** One category, or none, from the tree. `without` leaves out a category and everything below it, `maxDepth` what is too deep. */
const model = defineModel<string | null | undefined>({ required: true })
const props = defineProps<{ field?: Record<string, unknown>, empty?: null | '', emptyLabel?: string, without?: string, maxDepth?: number }>()
const { t, pick } = useLanguage()
const { flat } = useCategories()
const choices = computed(() => {
  const own = flat.value.find(item => item.ref === props.without)
  return flat.value.filter(item => !(own && item.path.includes(own.ref)) && item.depth <= (props.maxDepth ?? 3))
})
const value = computed({ get: () => model.value ?? '', set: next => void (model.value = next || (props.empty === undefined ? null : props.empty)) })
</script>

<template>
  <select
    v-bind="field"
    v-model="value"
  >
    <option value="">
      {{ emptyLabel ?? t('panel.none') }}
    </option>
    <option
      v-for="item in choices"
      :key="item.ref"
      :value="item.ref"
    >
      {{ `${'\u2003'.repeat(item.depth - 1)}${pick(item.name)}` }}
    </option>
  </select>
</template>
