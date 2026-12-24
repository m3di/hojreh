<script setup lang="ts">
const model = defineModel<boolean>({ required: true })
defineProps<{ label: string, hint?: string | null }>()
</script>

<template>
  <label class="check">
    <input
      v-model="model"
      type="checkbox"
      role="switch"
    >
    <span>
      {{ label }}
      <small
        v-if="hint"
        class="muted block"
      >{{ hint }}</small>
    </span>
  </label>
</template>

<style scoped>
.block { display: block; }
</style>
