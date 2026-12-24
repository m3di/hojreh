<script setup lang="ts">
import { productPath } from '#shared/paths'
import type { SectionProps } from '../props'

defineProps<SectionProps<'video-strip'>>()
const { pick, t, language } = useLanguage()
</script>

<template>
  <div class="wrap">
    <SectionHeading :text="pick(settings.heading)" />
    <ul
      class="scroller plain-list"
      :data-format="settings.format"
    >
      <li
        v-for="({ video, caption, product }, index) in data.videos"
        :key="index"
      >
        <div class="clip">
          <ShopVideo
            :video="video"
            sizes="(min-width: 48rem) 16rem, 60vw"
          />
          <component
            :is="product ? 'div' : 'p'"
            v-if="product || pick(caption)"
            class="caption"
          >
            <ShopLink
              v-if="product"
              :to="productPath(language, product.slug)"
              :data="`products/${encodeURIComponent(product.slug)}`"
            >
              {{ pick(caption) || product.title }}
            </ShopLink>
            <template v-else>
              {{ pick(caption) }}
            </template>
            <span v-if="product?.availability === 'out'">{{ t('shop.stock.out') }}</span>
            <PriceText
              v-else-if="product"
              :from="product.price.from"
              :to="product.price.to"
            />
          </component>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
ul { --clip: clamp(12rem, 21vw, 16rem); --clip-ratio: 9 / 16; padding-block-end: 0.75rem; }
ul[data-format='square'] { --clip: clamp(14rem, 26vw, 20rem); --clip-ratio: 1 / 1; }
ul[data-format='landscape'] { --clip: clamp(17rem, 40vw, 30rem); --clip-ratio: 16 / 9; }
li { inline-size: var(--clip); }
.clip { position: relative; overflow: hidden; aspect-ratio: var(--clip-ratio); border-radius: var(--radius); background: var(--color-surface-sunken); }
.clip :deep(.toggle) { inset-block: 0.35rem auto; }
.caption {
  position: absolute;
  inset-block-end: 0.5rem;
  inset-inline: 0.5rem;
  z-index: 1;
  margin: 0;
  padding: 0.4rem 0.75rem;
  border-radius: min(var(--radius), 14px);
  background: var(--color-surface-raised);
  font-size: 0.85rem;
}
.caption a { display: block; color: var(--color-text); font-weight: 700; text-decoration: none; }
/* The whole clip leads to the product. The pause button stays above it. */
.caption a::after { content: ''; position: absolute; inset: -100vmax 0 0; }
</style>
