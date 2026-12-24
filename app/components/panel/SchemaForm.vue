<script setup lang="ts">
import type { GroupField } from '~/forms/fields'
import type { Problem } from '~/utils/failure'

/** Draws every field of a generated form. `scope` is where the texts of its fields are found, such as `section.hero`. */
const model = defineModel<Record<string, unknown>>({ required: true })
defineProps<{ form: GroupField, scope: string, problems?: Record<string, Problem>, path?: string, hide?: string[] }>()
</script>

<template>
  <div class="stack-wide">
    <template
      v-for="field in form.fields"
      :key="field.key"
    >
      <PanelSchemaField
        v-if="field.kind !== 'fixed' && !hide?.includes(field.path)"
        :model-value="model[field.key]"
        :field="field"
        :scope="scope"
        :problems="problems"
        :path="path ? `${path}.${field.key}` : field.key"
        :hide="hide"
        :beside="model"
        @update:model-value="model = { ...model, [field.key]: $event }"
      />
    </template>
  </div>
</template>
