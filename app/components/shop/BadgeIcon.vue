<script setup lang="ts">
import type { BadgeIcon as Name } from '#shared/theme/parts'

const PATHS: Record<Name, string> = {
  delivery: 'M3 6h11v10H3zM14 9h4l3 3.500V16h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  packaging: 'M4 8l8-4 8 4v8.500l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8M8 6l8 4',
  return: 'M8 5 4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11H8',
  secure: 'M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6l-7-3ZM9 12l2.200 2.200L15.500 10',
  payment: 'M3 6h18v12H3zM3 10h18M7 15h4',
  support: 'M4 5h16v11h-8l-4.500 4V16H4zM8.500 9h7M8.500 12h4',
  original: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17ZM8 12l3 3 5-6',
  quality: 'm12 4 2.500 5.200 5.500.800-4 4 1 5.700-5-2.700-5 2.700 1-5.700-4-4 5.500-.800L12 4Z',
  gift: 'M4 9h16v4H4zM5.500 13v7h13v-7M12 9v11M12 9C9 9 7.500 7.500 8 5.800 8.500 4 11.500 4.500 12 9ZM12 9c3 0 4.500-1.500 4-3.200C15.500 4 12.500 4.500 12 9Z',
  handmade: 'M12 20C6 16 3.500 13 3.500 9.300 3.500 6.800 5.300 5 7.700 5 9.500 5 11 6 12 7.700 13 6 14.500 5 16.300 5c2.400 0 4.200 1.800 4.200 4.300C20.500 13 18 16 12 20Z',
  location: 'M12 21c4.500-5 7-8.300 7-11.500a7 7 0 1 0-14 0C5 12.700 7.500 16 12 21ZM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  time: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17ZM12 7.500V12l3 2',
}

defineProps<{ name: Name }>()
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    :class="{ directional: name === 'delivery' || name === 'return' }"
  ><path :d="PATHS[name]" /></svg>
</template>

<style scoped>
svg { flex: none; inline-size: 2.25rem; block-size: 2.25rem; fill: none; stroke: var(--color-primary-text); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.directional { transform: scaleX(var(--inline)); }
</style>
