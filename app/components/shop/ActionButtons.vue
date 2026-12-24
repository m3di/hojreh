<script setup lang="ts">
defineProps<{ buttons: { label: string, href: string }[], /** All of them stand out, not only the first. */ equal?: boolean }>()
</script>

<template>
  <div
    v-if="buttons.length"
    class="row"
  >
    <NuxtLink
      v-for="(button, index) in buttons"
      :key="index"
      class="button"
      :class="{ 'button-quiet': index > 0 && !equal }"
      :to="button.href"
    >{{ button.label }}</NuxtLink>
  </div>
</template>
