<script setup lang="ts">
/** Simple line drawings, part of the page so that nothing loads late. Decoration only: the text beside it says what it is. */
const PATHS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  products: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  categories: 'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v4H4zM14 15h6v4h-6z',
  stock: 'M5 20V10M12 20V4M19 20v-7',
  orders: 'M5 8h14l-1 12H6zM9 10V7a3 3 0 016 0v3',
  discounts: 'M4 12l8-8h8v8l-8 8zM15.5 8.5h.01',
  delivery: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z',
  payment: 'M3 6h18v12H3zM3 10h18M7 15h4',
  phone: 'M6 3h4l2 5-2.5 1.5a11 11 0 005 5L16 12l5 2v4a2 2 0 01-2 2A16 16 0 014 5a2 2 0 012-2z',
  media: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01',
  theme: 'M12 3a9 9 0 100 18c1.5 0 2-1 1.6-2.2-.5-1.4.3-2.8 1.9-2.8H18a3 3 0 003-3c0-5.5-4-10-9-10zM8 12h.01M10 8h.01M15 8h.01',
  pages: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  approvals: 'M4 5h16v14H4zM8 12l3 3 5-6',
  connections: 'M9 15l6-6M10 6l1-1a4 4 0 016 6l-1 1M14 18l-1 1a4 4 0 01-6-6l1-1',
  activity: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  settings: 'M5 7h9M18 7h1M5 17h1M10 17h9M16 5v4M8 15v4M5 12h14',
  staff: 'M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-3 2.5-5 6-5s6 2 6 5M16 5a3 3 0 010 6M18 15c2 .6 3 2.3 3 5',
  drivers: 'M8 3v5M16 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4',
  account: 'M12 12a4 4 0 100-8 4 4 0 000 8zM5 20c0-4 3-6 7-6s7 2 7 6',
  alerts: 'M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4',
  view: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  hidden: 'M4 4l16 16M9.5 6c.8-.3 1.6-.5 2.5-.5 6 0 9.5 6.5 9.5 6.5a17 17 0 01-3 3.6M6 8a17 17 0 00-3.5 4S6 18.5 12 18.5c1.3 0 2.5-.3 3.5-.8',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  back: 'M9 5l-7 7 7 7M2 12h20',
  next: 'M9 5l7 7-7 7',
  drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  upload: 'M12 16V5M7 10l5-5 5 5M4 19h16',
  link: 'M9 15l6-6M10 6l1-1a4 4 0 016 6l-1 1M14 18l-1 1a4 4 0 01-6-6l1-1',
  check: 'M5 13l4 4L19 7',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  video: 'M4 6h11v12H4zM15 11l5-3v8l-5-3z',
  key: 'M8 15a4 4 0 100-8 4 4 0 000 8zM12 11h9M18 11v4M15 11v3',
} as const
export type IconName = keyof typeof PATHS

defineProps<{ name: IconName }>()
/** Arrows that mean "back" or "onwards" follow the direction of reading. */
const MIRRORED: readonly string[] = ['back', 'next']
</script>

<template>
  <svg
    class="icon"
    :class="{ mirrored: MIRRORED.includes(name) }"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path :d="PATHS[name]" />
  </svg>
</template>

<style scoped>
.icon {
  flex: none;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mirrored:dir(rtl) { transform: scaleX(-1); }
</style>
