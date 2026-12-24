<script setup lang="ts">
const PATHS = {
  menu: 'M4 7h16M4 12h16M4 17h10',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M17.5 11a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM16 16l4.5 4.5',
  down: 'm6 9.5 6 6 6-6',
  next: 'm9 5 7 7-7 7',
  previous: 'm15 5-7 7 7 7',
  filter: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  home: 'm4 11 8-7 8 7v9h-5.5v-6h-5v6H4v-9Z',
  grid: 'M4 5.500h6v6H4zM14 5.500h6v6h-6zM4 15.500h6v5H4zM14 15.500h6v5h-6z',
  bag: 'M5 8h14l-1 12H6L5 8ZM9 10V6a3 3 0 0 1 6 0v4',
  box: 'M4 8l8-4 8 4v8.500l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'm5 12.500 4.500 4.500L19 7.500',
  play: 'M8 5.500v13l11-6.500-11-6.500Z',
  pause: 'M8.500 6v12M15.500 6v12',
} as const

const DIRECTIONAL = ['next', 'previous', 'menu']

defineProps<{ name: keyof typeof PATHS }>()
</script>

<template>
  <svg
    class="icon"
    :class="{ directional: DIRECTIONAL.includes(name) }"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path :d="PATHS[name]" />
  </svg>
</template>

<style scoped>
.icon {
  flex: none;
  inline-size: 1.5rem;
  block-size: 1.5rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.directional { transform: scaleX(var(--inline)); }
</style>
