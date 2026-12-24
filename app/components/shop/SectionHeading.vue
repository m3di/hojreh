<script setup lang="ts">
defineProps<{ text: string, link?: { href: string, label: string } | null }>()
</script>

<template>
  <div
    v-if="text || link"
    class="heading"
  >
    <h2 v-if="text">
      {{ text }}
    </h2>
    <NuxtLink
      v-if="link"
      :to="link.href"
    >{{ link.label }}</NuxtLink>
  </div>
</template>

<style scoped>
.heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 1rem; margin-block-end: var(--space); }
h2 { margin: 0; }
a { display: inline-flex; align-items: center; min-block-size: 44px; margin-inline-start: auto; }
</style>
