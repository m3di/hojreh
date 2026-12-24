<script setup lang="ts">
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'hero'>>()
const shop = useShop()
const { pick } = useLanguage()
const heading = computed(() => pick(props.settings.heading) || pick(shop.value.settings.name))
const cover = computed(() => props.settings.layout === 'cover')
const media = computed(() => cover.value ? props.data.media.slice(0, 1) : props.data.media)
/** Text on a photo needs a dark layer below it, and so always light text. */
const tone = computed(() => cover.value && media.value.length ? 'night' : props.settings.tone)
const ratio = computed(() => props.settings.layout === 'below'
  ? { compact: '3 / 1', regular: '16 / 7', tall: '16 / 9' }[props.settings.height]
  : { compact: '1 / 1', regular: '4 / 5', tall: '3 / 4' }[props.settings.height])
</script>

<template>
  <div
    class="hero band"
    :data-tone="tone"
    :data-layout="settings.layout"
    :data-height="settings.height"
    :data-media="media.length"
  >
    <div
      v-if="cover && media[0]"
      class="behind"
    >
      <ShopVideo
        v-if="media[0].item.kind === 'video'"
        :video="media[0].item"
        sizes="100vw"
        :eager="first"
      />
      <ShopImage
        v-else
        :image="media[0].item"
        sizes="100vw"
        :eager="first"
        fill
      />
    </div>
    <div class="wrap inner">
      <div class="copy">
        <component :is="first ? 'h1' : 'h2'">
          {{ heading }}
        </component>
        <p v-if="pick(settings.text)">
          {{ pick(settings.text) }}
        </p>
        <ActionButtons :buttons="data.buttons" />
      </div>
      <div
        v-if="!cover && media.length"
        class="pictures"
      >
        <div
          v-for="({ item, shape, href }, index) in media"
          :key="index"
          class="picture"
        >
          <MediaShape
            :item="item"
            :shape="shape"
            :ratio="ratio"
            :sizes="settings.layout === 'below' ? '(min-width: 48rem) 70rem, 92vw' : '(min-width: 48rem) 22rem, 55vw'"
            :eager="first"
          />
          <NuxtLink
            v-if="href"
            class="over"
            :to="href"
            :aria-label="item.alt || heading"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero[data-height='compact'] { --hero: 0; padding-block: calc(var(--space) * 1.75); }
.hero[data-height='regular'] { --hero: 24rem; }
.hero[data-height='tall'] { --hero: min(44rem, 78dvh); }
.inner { position: relative; display: grid; gap: calc(var(--space) * 2); align-items: center; min-block-size: var(--hero); }
.copy { overflow-wrap: anywhere; }
h1, h2 { font-size: calc(clamp(1.9rem, 1.2rem + 3vw, 3.6rem) * var(--heading-scale)); line-height: 1.25; }
.hero[data-height='compact'] :is(h1, h2) { font-size: calc(clamp(1.6rem, 1.1rem + 2vw, 2.4rem) * var(--heading-scale)); }
p { max-inline-size: 42ch; margin-block-end: 1.5rem; font-size: 1.1rem; white-space: pre-line; }

.pictures { display: grid; grid-template-columns: 1.25fr 1fr; gap: calc(var(--space) * 1.25); align-items: end; }
.hero[data-media='1'] .pictures { grid-template-columns: minmax(0, 1fr); }
.picture { position: relative; }
.over { position: absolute; inset: 0; z-index: 1; border-radius: var(--radius); }

@media (min-width: 48rem) {
  .hero[data-layout='beside']:not([data-media='0']) .inner { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); }
}
@media (max-width: 47.99rem) {
  .hero[data-height='regular'], .hero[data-height='tall'] { --hero: 0; }
  .hero[data-layout='beside'][data-media='1'] .picture { max-inline-size: 22rem; inline-size: 100%; margin-inline: auto; }
}

.hero[data-layout='below'] .copy { justify-self: center; text-align: center; }
.hero[data-layout='below'] .copy p { margin-inline: auto; }
.hero[data-layout='below'] .copy :deep(.row) { justify-content: center; }
.hero[data-layout='below']:not([data-media='0']) { --hero: 0; }

.behind { position: absolute; inset: 0; overflow: hidden; }
.behind::after { content: ''; position: absolute; inset: 0; background: rgb(0 0 0 / 0.6); }
.hero[data-layout='cover'][data-height='regular'] { --hero: 28rem; }
.hero[data-layout='cover'][data-height='tall'] { --hero: min(44rem, 78dvh); }
.hero[data-layout='cover'][data-height='compact'] { --hero: 15rem; }
.hero[data-layout='cover'] .inner { pointer-events: none; }
.hero[data-layout='cover'] .copy > * { pointer-events: auto; }
</style>
