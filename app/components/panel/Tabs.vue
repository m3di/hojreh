<script setup lang="ts">
/** Links between the pages of one area. */
defineProps<{ links: { to: string, label: string }[], label: string }>()
const route = useRoute()
const nav = useTemplateRef('nav')
// On a phone they do not all fit, so the open one is brought into view.
onMounted(() => nav.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }))
</script>

<template>
  <nav
    ref="nav"
    class="tabs"
    :aria-label="label"
  >
    <NuxtLink
      v-for="link in links"
      :key="link.to"
      :to="link.to"
      :aria-current="route.path === link.to ? 'page' : undefined"
    >{{ link.label }}</NuxtLink>
  </nav>
</template>

<style scoped>
.tabs { display: flex; gap: 0.25rem; overflow-x: auto; scrollbar-width: none; border-block-end: 1px solid var(--color-border); }
a { flex: none; display: grid; place-items: center; min-block-size: 44px; padding-inline: 0.875rem; color: var(--color-text-muted); text-decoration: none; }
a[aria-current] { color: var(--color-text); font-weight: 600; box-shadow: inset 0 -3px 0 var(--color-primary); }
</style>
