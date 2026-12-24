<script setup lang="ts">
import type { Problem } from '~/utils/failure'

/** A label, the field itself in the slot, a hint and what is wrong with it. Bind `field` to the input to connect them. */
const props = defineProps<{ label: string, hint?: string | null, problem?: Problem | null, optional?: boolean }>()
const { t } = useLanguage()
const id = useId()
const field = computed(() => ({
  'id': id,
  'aria-invalid': props.problem ? true : undefined,
  'aria-describedby': [props.hint && `${id}-hint`, props.problem && `${id}-problem`].filter(Boolean).join(' ') || undefined,
}))
</script>

<template>
  <div class="field">
    <label
      :for="id"
      class="field-label"
    >
      {{ label }}
      <small
        v-if="optional"
        class="muted optional"
      >{{ t('panel.optional') }}</small>
    </label>
    <slot :field="field" />
    <small
      v-if="hint"
      :id="`${id}-hint`"
      class="muted"
    >{{ hint }}</small>
    <span
      v-if="problem"
      :id="`${id}-problem`"
      class="problem"
      role="alert"
    >{{ t(problem.key, problem.values) }}</span>
  </div>
</template>

<style scoped>
.optional { font-weight: 400; }
</style>
