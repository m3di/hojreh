<script setup lang="ts">
import type { SectionProps } from '../props'
import type { BADGE_ICONS } from './schema'

const props = defineProps<SectionProps<'trust-badges'>>()
const { pick } = useLanguage()
const items = computed(() => props.settings.items.map(({ icon, title, text }) => ({ icon, title: pick(title), text: pick(text) }))
  .filter(item => item.title || item.text))

const PATHS: Record<typeof BADGE_ICONS[number], string> = {
  delivery: 'M3 6h11v10H3zM14 9h4l3 3.500V16h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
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
</script>

<template>
  <div
    :class="{ band: settings.tone !== 'plain' }"
    :data-tone="settings.tone"
  >
    <div class="wrap">
      <SectionHeading :text="pick(settings.heading)" />
      <ul
        class="badges plain-list"
        :data-layout="settings.layout"
      >
        <li
          v-for="(item, index) in items"
          :key="index"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            :class="{ directional: item.icon === 'delivery' || item.icon === 'return' }"
          ><path :d="PATHS[item.icon]" /></svg>
          <div>
            <strong v-if="item.title">{{ item.title }}</strong>
            <p v-if="item.text">
              {{ item.text }}
            </p>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.badges { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr)); gap: calc(var(--space) * 1.5) var(--space); }
li { display: grid; gap: 0.5rem; align-content: start; }
.badges[data-layout='stacked'] li { justify-items: center; text-align: center; }
.badges[data-layout='beside'] { grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); }
.badges[data-layout='beside'] li { grid-template-columns: auto minmax(0, 1fr); gap: 0.85rem; }
svg { inline-size: 2.25rem; block-size: 2.25rem; fill: none; stroke: var(--color-primary-text); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.directional { transform: scaleX(var(--inline)); }
p { margin: 0.1rem 0 0; max-inline-size: 32ch; color: var(--color-text-muted); font-size: 0.925rem; }
</style>
