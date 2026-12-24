<script setup lang="ts">
import { categoryPath } from '#shared/paths'
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'category-tiles'>>()
const { pick, language } = useLanguage()
const round = computed(() => props.settings.shape === 'circle' || props.settings.shape === 'scallop')
const inside = computed(() => props.settings.names === 'inside' && !round.value)
const sizes = computed(() => ({
  small: '(min-width: 48rem) 8rem, 24vw', regular: '(min-width: 48rem) 11rem, 33vw', large: '(min-width: 48rem) 18rem, 50vw',
})[props.settings.size])
</script>

<template>
  <div
    :class="{ band: settings.tone !== 'plain' }"
    :data-tone="settings.tone"
  >
    <div class="wrap">
      <SectionHeading :text="pick(settings.heading)" />
      <ul
        class="tiles plain-list"
        :class="{ scroller: settings.layout === 'scroll' }"
        :data-size="settings.size"
        :data-layout="settings.layout"
      >
        <li
          v-for="tile in data.tiles"
          :key="tile.slug"
        >
          <ShopLink
            class="tile"
            :class="{ inside }"
            :to="categoryPath(language, tile.slug)"
            :data="`categories/${encodeURIComponent(tile.slug)}`"
          >
            <MediaShape
              :data-tone="settings.tileTone"
              class="picture"
              :item="tile.image ? { kind: 'image', ...tile.image } : null"
              :shape="settings.shape"
              :ratio="settings.shape === 'arch' ? '4 / 5' : '1 / 1'"
              :sizes="sizes"
              :eager="first"
              alt=""
            >
              <LazyCategoryIcon
                v-if="tile.icon"
                :name="tile.icon"
              />
              <span
                v-else
                class="letter"
                aria-hidden="true"
              >{{ [...tile.name][0] }}</span>
            </MediaShape>
            <span class="name">{{ tile.name }}</span>
          </ShopLink>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.tiles { --tile: 11rem; --per-row: 3; }
.tiles[data-size='small'] { --tile: 7.5rem; --per-row: 4; }
.tiles[data-size='large'] { --tile: 17rem; --per-row: 2; }
.tiles[data-layout='grid'] { display: grid; grid-template-columns: repeat(var(--per-row), minmax(0, 1fr)); gap: calc(var(--space) * 1.25) var(--space); }
.tiles[data-layout='scroll'] > li { inline-size: min(var(--tile), 42vw); }
.tiles[data-layout='scroll'][data-size='small'] > li { inline-size: 5.25rem; }
/* Outlines and shadows reach past the tiles. */
.tiles[data-layout='scroll'] { margin: -0.5rem; padding: 0.5rem 0.5rem 1rem; }
@media (min-width: 48rem) {
  .tiles[data-layout='grid'] { grid-template-columns: repeat(auto-fit, minmax(var(--tile), 1fr)); }
  .tiles[data-layout='grid'] > li { inline-size: 100%; max-inline-size: calc(var(--tile) * 1.6); justify-self: center; }
  .tiles[data-layout='scroll'][data-size='small'] > li { inline-size: var(--tile); }
}
.tile { position: relative; display: grid; gap: 0.5rem; color: var(--color-text); text-align: center; text-decoration: none; transition: transform 150ms; }
.tile:active { transform: scale(0.96); }
.picture { inline-size: 100%; }
.picture:not([data-shape='scallop']) { box-shadow: var(--shadow-raised); }
.picture :deep(img) { transition: transform 200ms; }
@media (hover: hover) { .tile:hover .picture :deep(img) { transform: scale(1.035); } }
.letter { font-family: var(--font-heading); font-size: 2.25rem; font-weight: 700; color: var(--color-text); }
.name { font-weight: 600; line-height: 1.5; }
.inside .name {
  position: absolute;
  inset-block-end: 0.5rem;
  inset-inline: 0.5rem;
  padding: 0.35rem 0.5rem;
  border-radius: var(--radius);
  background: var(--color-surface-raised);
  color: var(--ink);
}
</style>
