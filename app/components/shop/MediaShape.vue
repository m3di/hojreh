<script setup lang="ts">
import type { Shape } from '#shared/theme/parts'
import type { PublicMedia } from '~~/server/operations/media/view'

/** A photo or video in one of the theme's outlines. The caller gives its width; `ratio` is width / height. */
withDefaults(defineProps<{
  item: PublicMedia | null
  shape: Shape
  ratio?: string
  sizes: string
  eager?: boolean
  alt?: string
}>(), { ratio: '1 / 1', alt: undefined })
</script>

<template>
  <div
    class="shape"
    :data-shape="shape"
    :style="{ '--shape-ratio': shape === 'circle' || shape === 'scallop' ? '1 / 1' : ratio }"
  >
    <ShopVideo
      v-if="item?.kind === 'video'"
      :video="item"
      :sizes="sizes"
      :eager="eager"
    />
    <ShopImage
      v-else-if="item"
      :image="item"
      :sizes="sizes"
      :eager="eager"
      :alt="alt"
      fill
    />
    <slot v-else />
  </div>
</template>

<style scoped>
.shape {
  position: relative;
  display: grid;
  /* Never taller than the outline, or the point to keep in view would be measured on the part that is cut off. */
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  overflow: hidden;
  aspect-ratio: var(--shape-ratio);
  border-radius: var(--radius);
  background-color: var(--tone-fill, var(--color-surface-sunken));
}
.shape[data-shape='arch'] { border-start-start-radius: 999px; border-start-end-radius: 999px; }
.shape[data-shape='circle'] { border-radius: 50%; }
/* A disc with twelve smaller ones on its edge. */
.shape[data-shape='scallop'] {
  --scallop: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='41'/%3E%3Cg id='a'%3E%3Ccircle cx='50' cy='11' r='11'/%3E%3Ccircle cx='50' cy='89' r='11'/%3E%3Ccircle cx='11' cy='50' r='11'/%3E%3Ccircle cx='89' cy='50' r='11'/%3E%3C/g%3E%3Cuse href='%23a' transform='rotate(30 50 50)'/%3E%3Cuse href='%23a' transform='rotate(60 50 50)'/%3E%3C/svg%3E");
  border-radius: 0;
  mask: var(--scallop) center / 100% 100%;
}
/* A round outline would cut off the pause button in the corner. */
.shape:is([data-shape='circle'], [data-shape='scallop']) :deep(.toggle) { inset-block-end: 6%; inset-inline: 0; margin-inline: auto; }
</style>
