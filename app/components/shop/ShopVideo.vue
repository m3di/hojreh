<script setup lang="ts">
import type { PublicVideo } from '~~/server/operations/media/view'

/**
 * A silent video that fills its box. It plays while at least half of it is visible, unless the visitor prefers
 * little motion or data, or has paused it. The poster is an ordinary image below it, so it is never missing.
 */
defineProps<{ video: PublicVideo, sizes: string, eager?: boolean }>()

const { t } = useLanguage()
const element = useTemplateRef('element')
const playing = ref(false)
let stopped = false
let observer: IntersectionObserver | undefined

const play = () => element.value?.play().catch(() => { playing.value = false })

function toggle() {
  if (!element.value) return
  stopped = !element.value.paused
  if (stopped) element.value.pause()
  else void play()
}

onMounted(() => {
  const video = element.value
  if (!video) return
  // Vue sets it as a property only after creating the element, and browsers refuse to start a video with sound.
  video.muted = true
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  observer = new IntersectionObserver(([entry]) => {
    if (!entry!.isIntersecting) video.pause()
    else if (!stopped && !motion.matches && !savesData()) void play()
  }, { threshold: 0.5 })
  observer.observe(video)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="film">
    <ShopImage
      v-if="video.poster"
      :image="video.poster"
      :sizes="sizes"
      :eager="eager"
      fill
      alt=""
    />
    <video
      ref="element"
      muted
      loop
      playsinline
      preload="none"
      :width="video.width"
      :height="video.height"
      :aria-label="video.alt || undefined"
      :style="{ objectPosition: focusPosition(video.focus) }"
      @play="playing = true"
      @pause="playing = false"
    >
      <source
        v-for="source in video.sources"
        :key="source.url"
        :src="source.url"
        :type="source.contentType"
      >
    </video>
    <button
      class="icon-button toggle"
      type="button"
      :aria-label="t(playing ? 'shop.video.pause' : 'shop.video.play')"
      @click="toggle"
    >
      <span><ShopIcon :name="playing ? 'pause' : 'play'" /></span>
    </button>
  </div>
</template>

<style scoped>
.film { position: relative; inline-size: 100%; block-size: 100%; }
video { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
.toggle { position: absolute; inset-block-end: 0.35rem; inset-inline-end: 0.35rem; z-index: 2; }
.toggle span {
  display: grid;
  place-items: center;
  inline-size: 2.1rem;
  block-size: 2.1rem;
  border-radius: 50%;
  background: var(--color-surface-raised);
  color: var(--ink);
}
.toggle .icon { inline-size: 1.1rem; block-size: 1.1rem; }
</style>
