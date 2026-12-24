<script setup lang="ts">
import type { BadgeIcon } from '#shared/theme/parts'

defineProps<{ facts: { icon: BadgeIcon, text: string }[] }>()
</script>

<template>
  <ul class="facts plain-list">
    <li
      v-for="(fact, index) in facts"
      :key="index"
    >
      <BadgeIcon :name="fact.icon" />
      {{ fact.text }}
    </li>
  </ul>
</template>

<style scoped>
.facts { display: grid; gap: 0.5rem; margin-block-start: 1.25rem; padding-block-start: 1rem; border-block-start: 1px solid var(--color-border); font-size: 0.95rem; }
li { display: flex; align-items: center; gap: 0.65rem; overflow-wrap: anywhere; }
li > svg { inline-size: 1.5rem; block-size: 1.5rem; }
</style>
