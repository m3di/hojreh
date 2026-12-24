<script setup lang="ts">
/** A color by the browser's own picker or by its code. */
const model = defineModel<string | null>({ required: true })
defineProps<{ field?: Record<string, unknown> }>()
const { t } = useLanguage()
const isColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value)
const text = ref(model.value ?? '')
watch(model, value => void (text.value = value ?? ''))

function type(event: Event) {
  text.value = (event.target as HTMLInputElement).value
  const typed = text.value.trim()
  const value = typed && !typed.startsWith('#') ? `#${typed}` : typed
  if (isColor(value)) model.value = value.toLowerCase()
}
</script>

<template>
  <span class="color">
    <input
      type="color"
      :value="model && isColor(model) ? model : '#888888'"
      :aria-label="t('panel.color.pick')"
      @input="model = ($event.target as HTMLInputElement).value"
    >
    <input
      v-bind="field"
      :value="text"
      dir="ltr"
      maxlength="7"
      spellcheck="false"
      autocomplete="off"
      @input="type"
      @blur="text = model ?? ''"
    >
  </span>
</template>

<style scoped>
.color { display: flex; gap: 0.5rem; max-inline-size: 16rem; }
input[type='color'] { flex: none; inline-size: 56px; block-size: 44px; padding: 3px; border: 1px solid var(--color-border-control); border-radius: 10px; background: var(--color-surface); cursor: pointer; }
</style>
