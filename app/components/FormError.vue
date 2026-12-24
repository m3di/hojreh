<script setup lang="ts">
import type { Problem } from '~/utils/failure'
import type { MessageKey } from '~/utils/messages'

/** Announced to screen readers when it appears. Takes a text's key, or the result of `describeFailure(error)`. */
const props = defineProps<{ message: MessageKey | Problem | null }>()
const { t } = useLanguage()
const problem = computed(() => typeof props.message === 'string' ? { key: props.message } : props.message)
</script>

<template>
  <p
    role="alert"
    class="form-error"
  >
    {{ problem ? t(problem.key, problem.values) : '' }}
  </p>
</template>

<style scoped>
.form-error { min-block-size: 1.7em; margin-block: 0.25rem; color: var(--color-danger-text); }
/* Always in the page, so that its text is announced, but out of the way of grids that leave gaps. */
.form-error:empty { position: absolute; min-block-size: 0; margin: 0; }
</style>
