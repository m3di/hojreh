<script setup lang="ts">
/** The top of a page: where it goes back to, its name, and what can be done here. */
defineProps<{ title: string, back?: { to: string, label: string }, text?: string }>()
</script>

<template>
  <header class="page-header">
    <NuxtLink
      v-if="back"
      :to="back.to"
      class="back"
    >
      <PanelIcon name="back" />{{ back.label }}
    </NuxtLink>
    <div class="row">
      <h1 class="grow">
        <bdi>{{ title }}</bdi>
      </h1>
      <slot />
    </div>
    <p
      v-if="text"
      class="muted"
    >
      {{ text }}
    </p>
  </header>
</template>

<style scoped>
.page-header { display: grid; gap: 0.5rem; }
.back { display: inline-flex; align-items: center; gap: 0.5rem; min-block-size: 44px; justify-self: start; color: var(--color-text-muted); text-decoration: none; }
</style>
