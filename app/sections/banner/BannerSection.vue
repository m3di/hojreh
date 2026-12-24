<script setup lang="ts">
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'banner'>>()
const { pick } = useLanguage()
const behind = computed(() => props.settings.layout === 'behind' && !!props.data.image)
</script>

<template>
  <div :class="settings.width === 'contained' ? 'wrap' : undefined">
    <div
      class="banner"
      :class="settings.width === 'contained' ? 'block' : 'band'"
      :data-tone="behind ? 'night' : settings.tone"
      :data-behind="behind"
      :data-image="!!data.image"
    >
      <ShopImage
        v-if="data.image && behind"
        class="picture"
        :image="data.image"
        sizes="100vw"
        :eager="first"
        fill
      />
      <div
        class="inner"
        :class="{ wrap: settings.width === 'full' }"
      >
        <div class="copy">
          <h2 v-if="pick(settings.heading)">
            {{ pick(settings.heading) }}
          </h2>
          <p v-if="pick(settings.text)">
            {{ pick(settings.text) }}
          </p>
          <ActionButtons
            :buttons="data.buttons"
            equal
          />
        </div>
        <div
          v-if="data.image && !behind"
          class="beside"
        >
          <ShopImage
            :image="data.image"
            sizes="(min-width: 48rem) 37rem, 92vw"
            :eager="first"
            fill
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.banner { position: relative; }
.block { overflow: hidden; border-radius: calc(var(--radius) * 1.5); }
.block[data-tone='plain'] { border: 1px solid var(--color-border); }
.inner { position: relative; display: grid; align-items: center; }
.block .copy { padding: clamp(1.5rem, 5vw, 3.5rem); }
.copy h2 { font-size: calc(clamp(1.4rem, 1.1rem + 1.5vw, 2.2rem) * var(--heading-scale)); }
p { max-inline-size: 50ch; white-space: pre-line; }
.copy > :last-child { margin-block-end: 0; }
.beside { overflow: hidden; block-size: clamp(14rem, 40vw, 26rem); }
.band .beside { border-radius: var(--radius); }
.band .inner { gap: calc(var(--space) * 2); }
@media (min-width: 48rem) { [data-image='true'][data-behind='false'] .inner { grid-template-columns: 1fr 1fr; } }
[data-behind='true'] .inner { min-block-size: clamp(16rem, 36vw, 26rem); }
.picture { position: absolute; inset: 0; }
[data-behind='true']::before { content: ''; position: absolute; inset: 0; z-index: 1; background: rgb(0 0 0 / 0.6); }
[data-behind='true'] .inner { z-index: 2; }
</style>
