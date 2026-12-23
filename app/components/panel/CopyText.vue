<script setup lang="ts">
/** A value to copy by button. It stays selectable for browsers that refuse the clipboard, as on plain http. */
const props = defineProps<{ text: string, label: string }>()
const { t } = useLanguage()
const field = useTemplateRef('field')
const copied = ref(false)

async function copy() {
  field.value?.select()
  try {
    await navigator.clipboard.writeText(props.text)
    copied.value = true
    setTimeout(() => copied.value = false, 2000)
  }
  catch { /* The text is selected, so the person can copy it with the keyboard or the menu. */ }
}
</script>

<template>
  <div class="copy">
    <input
      ref="field"
      :value="text"
      :aria-label="label"
      readonly
      dir="ltr"
      @focus="field?.select()"
    >
    <button
      class="button button-quiet"
      type="button"
      @click="copy"
    >
      {{ t('panel.copy') }}
    </button>
    <span
      class="state"
      role="status"
    >{{ copied ? t('panel.copied') : '' }}</span>
  </div>
</template>

<style scoped>
.copy { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-block-end: var(--space); }
input {
  flex: 1 1 14rem;
  min-inline-size: 0;
  min-block-size: 44px;
  padding-inline: 0.75rem;
  border: 1px solid var(--color-border-control);
  border-radius: var(--radius);
  background: var(--color-surface-sunken);
  font-family: ui-monospace, monospace;
}
.state { min-inline-size: 5rem; }
</style>
