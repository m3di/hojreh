<script setup lang="ts">
/** One of a few: buttons side by side while they are few, a list when they are many. */
const model = defineModel<string>({ required: true })
defineProps<{ label: string, hint?: string | null, options: { value: string, label: string }[] }>()
const name = useId()
</script>

<template>
  <fieldset
    v-if="options.length <= 4"
    class="choice"
  >
    <legend class="field-label">
      {{ label }}
    </legend>
    <div class="options">
      <label
        v-for="option in options"
        :key="option.value"
        class="option"
      >
        <input
          v-model="model"
          type="radio"
          class="visually-hidden"
          :name="name"
          :value="option.value"
        >
        <span>{{ option.label }}</span>
      </label>
    </div>
    <small
      v-if="hint"
      class="muted"
    >{{ hint }}</small>
  </fieldset>
  <PanelField
    v-else
    v-slot="{ field }"
    :label="label"
    :hint="hint"
  >
    <select
      v-bind="field"
      v-model="model"
    >
      <option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
      >
        {{ option.label }}
      </option>
    </select>
  </PanelField>
</template>

<style scoped>
.choice { display: grid; gap: 0.25rem; margin: 0; padding: 0; border: 0; }
legend { padding: 0; margin-block-end: 0.25rem; }
.options { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.option { position: relative; cursor: pointer; }
.option span { display: grid; place-items: center; min-block-size: 44px; padding-inline: 1rem; border: 1px solid var(--color-border-control); border-radius: 10px; background: var(--color-surface); }
.option input:checked + span { border-color: var(--color-primary); background: var(--color-primary-soft); color: var(--color-on-primary-soft); font-weight: 600; box-shadow: inset 0 0 0 1px var(--color-primary); }
.option input:focus-visible + span { outline: 2px solid var(--color-focus); outline-offset: 2px; }
</style>
