<script setup lang="ts">
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'trust-badges'>>()
const { pick } = useLanguage()
const items = computed(() => props.settings.items.map(({ icon, title, text }) => ({ icon, title: pick(title), text: pick(text) }))
  .filter(item => item.title || item.text))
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
          <BadgeIcon :name="item.icon" />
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
p { margin: 0.1rem 0 0; max-inline-size: 32ch; color: var(--color-text-muted); font-size: 0.925rem; }
</style>
