<script setup lang="ts">
import type { Problem } from '~/utils/failure'

/** Stays in reach at the bottom of a long form. It appears in place, so nothing on the page moves. */
withDefaults(defineProps<{
  dirty: boolean
  busy: boolean
  problem: Problem | null
  label?: string
  /** After a collision with somebody else: the fields that both changed. */
  clash?: string[] | null
  clashLabel?: (path: string) => string
}>(), { label: undefined, clash: null, clashLabel: undefined })
const emit = defineEmits<{ discard: [] }>()
const { t } = useLanguage()

// Short news stays above the bar, however much the bar has to say.
const bar = useTemplateRef<HTMLElement>('bar')
const page = () => document.documentElement.style
let watcher: ResizeObserver | undefined
onMounted(() => {
  watcher = new ResizeObserver(() => page().setProperty('--save-bar', `${bar.value?.offsetHeight ?? 0}px`))
  watcher.observe(bar.value!)
})
onBeforeUnmount(() => {
  watcher?.disconnect()
  page().removeProperty('--save-bar')
})
</script>

<template>
  <div
    ref="bar"
    class="save-bar"
  >
    <PanelConflict
      :clash="clash"
      :label="clashLabel"
    />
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
/* A long list of fields must leave the form in view. */
.save-bar > :deep(.note) { max-block-size: 35dvh; margin-block-end: 0.75rem; overflow-y: auto; }
</style>
