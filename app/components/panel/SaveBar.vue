<script setup lang="ts">
import type { Problem } from '~/utils/failure'

/** Stays in reach at the bottom of a long form. It appears in place, so nothing on the page moves. */
defineProps<{ dirty: boolean, busy: boolean, problem: Problem | null, label?: string }>()
const emit = defineEmits<{ discard: [] }>()
const { t } = useLanguage()
</script>

<template>
  <div class="save-bar">
    <FormError :message="problem" />
    <div class="row">
      <button
        class="button"
        :disabled="busy || !dirty"
      >
        {{ busy ? t('panel.saving') : label ?? t('panel.save') }}
      </button>
      <button
        v-if="dirty"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="emit('discard')"
      >
        {{ t('panel.discard') }}
      </button>
      <small class="muted">{{ dirty ? t('panel.unsaved.state') : t('panel.saved.state') }}</small>
    </div>
  </div>
</template>

<style scoped>
.save-bar {
  position: sticky;
  z-index: 5;
  inset-block-end: 0;
  margin-inline: -1rem;
  padding: 0.75rem 1rem max(0.75rem, env(safe-area-inset-bottom));
  border-block-start: 1px solid var(--color-border);
  background: var(--color-surface);
}
</style>
