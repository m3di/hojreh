<script setup lang="ts">
import type { CategoryIcon } from '~/sections/category-tiles/schema'

const PATHS: Record<CategoryIcon, string> = {
  cup: 'M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8ZM16 9.500h1.500a2.500 2.500 0 0 1 0 5H16M8.500 3v2.500M12.500 3v2.500',
  teapot: 'M7 9h9a5 5 0 0 1 1 3c0 4-2 7-3.500 7h-4C8 19 6 16 6 12a5 5 0 0 1 1-3ZM6.500 14 2.500 9M17 11h1.500a2 2 0 0 1 0 5H16M8.500 9a3 3 0 0 1 6 0M11.500 6V5',
  bottle: 'M10 3h4M10.500 3v4L8 10.500V20a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-9.500L13.500 7V3M8 13h8M8 17.500h8',
  plate: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16.500 12a4.500 4.500 0 1 1-9 0 4.500 4.500 0 0 1 9 0Z',
  pot: 'M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-7ZM5 12.500H2.500M19 12.500h2.500M4 10h16M8 10a4 3.500 0 0 1 8 0M12 6.500V5',
  lamp: 'M8.500 4h7l3 9h-13l3-9ZM12 13v7M8 20h8',
  candle: 'M8 11h8v9H8v-9ZM12 11V9M12 3c1.500 1.800 2 2.600 2 3.500a2 2 0 0 1-4 0C10 5.600 10.500 4.800 12 3ZM5 20h14',
  furniture: 'M6 11V7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4M4 10.500a2 2 0 0 1 3 1.700V14h10v-1.800a2 2 0 1 1 3 1.700V18H4v-4.100a2 2 0 0 1 0-3.400ZM6 18v2M18 18v2',
  plant: 'M8 15h8l-1 6H9l-1-6ZM12 15V8M12 10c0-3 2-5 6-5 0 4-2 6-6 6M12 12.500c0-2.500-2-4.500-5.500-4.500 0 3.500 2 5 5.500 5',
  clothes: 'M9 4 4 7l2 4.500 2-1V20h8v-9.500l2 1L20 7l-5-3a3 3 0 0 1-6 0Z',
  shoe: 'M3 8v9h18v-2c0-2-2-2.500-4-3-2.500-.700-3.500-2.500-4.500-4.500L9 9.500C7 10 5 9.500 3 8ZM3 14.500h18M12.500 10.500l-1.500 1M14.500 12l-1.500 1',
  bag: 'M5 9h14l1 11H4L5 9ZM8.500 12V7a3.500 3.500 0 0 1 7 0v5',
  jewelry: 'M7.500 4h9L20 9l-8 11L4 9l3.500-5ZM4 9h16M9.500 9 12 20l2.500-11L12 4 9.500 9Z',
  beauty: 'M9 11h6v9H9v-9ZM10 11V6l4-2.500V11M9 14.500h6',
  book: 'M12 6.500C10 5 7 4.500 3.500 5v13c3.500-.500 6.500 0 8.500 1.500 2-1.500 5-2 8.500-1.500V5C17 4.500 14 5 12 6.500ZM12 6.500v13',
  pen: 'M4 20l1-4.500L16 4.500 19.500 8l-11 11L4 20ZM13.500 7l3.500 3.500',
  toy: 'M4 13h7v7H4v-7ZM13 13h7v7h-7v-7ZM8.500 4h7v7h-7V4Z',
  device: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2',
  food: 'M12 8c-2-1.500-7-1-7 4.500C5 17 8 20.500 10 20.500c1 0 1.300-.500 2-.500s1 .500 2 .500c2 0 5-3.500 5-8C19 7 14 6.500 12 8ZM12 8c0-2.500 1-4 3-5',
  gift: 'M4 9h16v3H4V9ZM5.500 12v8h13v-8M12 9v11M12 9C8 9 7.500 4.500 10 4.500c1.500 0 2 2.500 2 4.500ZM12 9c4 0 4.500-4.500 2-4.500-1.500 0-2 2.500-2 4.500Z',
}

defineProps<{ name: CategoryIcon }>()
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
  ><path :d="PATHS[name]" /></svg>
</template>

<style scoped>
svg { inline-size: 42%; block-size: 42%; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
</style>
