<script setup lang="ts">
/** Stands where a page could not be loaded. */
defineProps<{ error: unknown }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useLanguage()
</script>

<template>
  <div class="card">
    <FormError :message="describeFailure(error)" />
    <button
      class="button button-quiet"
      type="button"
      @click="emit('retry')"
    >
      {{ t('panel.retry') }}
    </button>
  </div>
</template>
