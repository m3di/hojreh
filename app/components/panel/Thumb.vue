<script setup lang="ts">
import type { MediaItem } from '~/composables/useUploads'

/** A small still picture of an image or video. Its space is fixed, so a late picture moves nothing. */
const props = defineProps<{ item: Pick<MediaItem, 'kind' | 'files' | 'poster' | 'placeholder' | 'alt'> & Partial<Pick<MediaItem, 'focus'>> | null | undefined, size?: 'small' | 'medium' | 'fill' }>()
const { pick } = useLanguage()
const url = computed(() => {
  const { item, size = 'small' } = props
  if (!item) return null
  if (item.kind === 'video') return item.poster?.url ?? null
  // Twice the shown size, for dense screens.
  const wanted = size === 'small' ? 112 : 400
  return (item.files.find(file => (file.width ?? 0) >= wanted) ?? item.files.at(-1))?.url ?? null
})
</script>

<template>
  <span
    class="thumb"
    :class="size ?? 'small'"
  >
    <img
      v-if="url"
      :src="url"
      :alt="item ? pick(item.alt) : ''"
      loading="lazy"
      decoding="async"
      :style="{ objectPosition: focusPosition(item?.focus ?? item?.poster?.focus) }"
    >
    <PanelIcon
      v-else
      :name="item?.kind === 'video' ? 'video' : 'media'"
    />
    <span
      v-if="item?.kind === 'video' && url"
      class="mark"
    ><PanelIcon name="video" /></span>
  </span>
</template>

<style scoped>
.thumb { position: relative; display: grid; flex: none; place-items: center; overflow: hidden; border-radius: 10px; background: var(--color-surface-sunken); color: var(--color-text-muted); }
.small { inline-size: 56px; block-size: 56px; }
.medium { inline-size: 112px; block-size: 112px; }
.fill { inline-size: 100%; aspect-ratio: 1; }
img { inline-size: 100%; block-size: 100%; object-fit: cover; }
.mark { position: absolute; inset-block-end: 4px; inset-inline-start: 4px; display: grid; padding: 2px; border-radius: 6px; background: var(--color-surface-raised); color: var(--color-text); }
</style>
