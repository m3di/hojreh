<script setup lang="ts">
/** A field of a form with its label, a hint and what is wrong with it, all connected for screen readers. */
defineOptions({ inheritAttrs: false })
defineProps<{ label: string, hint?: string, problem?: string, options?: { value: string, label: string }[], empty?: string, multiline?: boolean }>()
const value = defineModel<string>({ required: true })
const id = useId()
const attrs = useAttrs()
/** `class` is for the place in the layout, everything else for the control. */
const control = computed(() => ({ ...attrs, class: undefined }))
</script>

<template>
  <div
    class="form-field"
    :class="$attrs.class"
  >
    <label :for="id">{{ label }}</label>
    <select
      v-if="options"
      :id="id"
      v-model="value"
      v-bind="control"
      :aria-invalid="!!problem || undefined"
      :aria-describedby="`${id}-more`"
    >
      <option
        value=""
        disabled
      >
        {{ empty }}
      </option>
      <option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
      >
        {{ option.label }}
      </option>
    </select>
    <textarea
      v-else-if="multiline"
      :id="id"
      v-model="value"
      rows="2"
      v-bind="control"
      :aria-invalid="!!problem || undefined"
      :aria-describedby="`${id}-more`"
    />
    <input
      v-else
      :id="id"
      v-model="value"
      v-bind="control"
      :aria-invalid="!!problem || undefined"
      :aria-describedby="`${id}-more`"
    >
    <p
      :id="`${id}-more`"
      :class="{ problem }"
    >
      {{ problem || hint }}
    </p>
  </div>
</template>

<style scoped>
.form-field { display: grid; align-content: start; gap: 0.25rem; min-inline-size: 0; }
label { font-weight: 600; }
input, select, textarea { inline-size: 100%; min-inline-size: 0; min-block-size: 48px; padding: 0.4rem 0.75rem; border: 1px solid var(--color-border-control); border-radius: var(--radius); background: var(--color-surface-raised); color: var(--ink); }
textarea { resize: vertical; }
/* Numbers are read from left to right, and still stand at the start of the line. */
:root[dir='rtl'] input[dir='ltr'] { text-align: right; }
[aria-invalid] { border-color: var(--color-danger-text); }
p { min-block-size: 1.5em; margin: 0; color: var(--color-text-muted); font-size: 0.85rem; line-height: 1.5; }
.problem { color: var(--color-danger-text); }
</style>
