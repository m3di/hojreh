<script setup lang="ts">
import type { MessageKey } from '~/utils/messages'

/** Announced to screen readers when it appears. Pass the result of `failureMessage(error)`. */
defineProps<{ message: MessageKey | null }>()
const { t } = useLanguage()
</script>

<template>
  <p
    role="alert"
    class="form-error"
  >
    {{ message ? t(message) : '' }}
  </p>
</template>

<style scoped>
.form-error { min-block-size: 1.7em; color: var(--color-danger-text); }
</style>
