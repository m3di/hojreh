<script setup lang="ts">
import type { PublicImage, PublicMedia } from '~~/server/operations/media/view'

const props = defineProps<{
  product: string
  title: string
  media: PublicMedia[]
  /** The photo of the chosen variant. The gallery moves to it. */
  chosen: PublicImage | null
  /** A wide row of photos instead of one at a time. */
  wide: boolean
}>()
const { t } = useLanguage()

/** A variant can have a photo that is not in the gallery itself. It then stands last. */
const extra = ref<PublicImage | null>(null)
const items = computed<PublicMedia[]>(() => extra.value ? [...props.media, { kind: 'image', ...extra.value }] : props.media)
const track = useTemplateRef('track')
/** Several photos can be in view in the wide row: the one asked for counts, or else the first. */
const inView = ref(new Set<number>())
const asked = ref(0)
const current = computed(() => inView.value.has(asked.value) || !inView.value.size ? asked.value : Math.min(...inView.value))
const sizes = computed(() => props.wide ? '(min-width: 48rem) 36rem, 100vw' : '(min-width: 48rem) 37rem, 100vw')

function show(index: number, behavior: ScrollBehavior = 'smooth') {
  const slide = track.value?.children[index] as HTMLElement | undefined
  if (!slide || !track.value) return
  asked.value = index
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const box = track.value.getBoundingClientRect()
  const own = slide.getBoundingClientRect()
  track.value.scrollBy({ left: own.left + own.width / 2 - box.left - box.width / 2, behavior: still ? 'instant' : behavior })
}

watch(() => props.chosen, async (image) => {
  if (!image) return
  if (!items.value.some(item => item.ref === image.ref)) {
    extra.value = image
    await nextTick()
  }
  show(items.value.findIndex(item => item.ref === image.ref), 'instant')
})

let observer: IntersectionObserver | undefined
onMounted(() => {
  const slides = track.value?.children
  if (!slides?.length) return
  carryPhoto(props.product, slides[0] as HTMLElement)
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const index = [...track.value!.children].indexOf(entry.target)
      if (entry.isIntersecting) inView.value.add(index)
      else inView.value.delete(index)
    }
  }, { root: track.value, threshold: 0.6 })
  for (const slide of slides) observer.observe(slide)
})
watch(extra, () => nextTick(() => { if (track.value?.lastElementChild) observer?.observe(track.value.lastElementChild) }))
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div
    class="gallery"
    :data-wide="wide"
  >
    <ul
      ref="track"
      class="track plain-list"
      tabindex="0"
      :aria-label="t('shop.product.photos')"
    >
      <li
        v-for="(item, index) in items"
        :key="item.ref"
      >
        <ShopVideo
          v-if="item.kind === 'video'"
          :video="item"
          :sizes="sizes"
          :eager="index === 0"
        />
        <ShopImage
          v-else
          :image="item"
          :sizes="sizes"
          :eager="index === 0"
          fill
          :alt="item.alt || t('shop.product.photo', { title, number: index + 1 })"
        />
      </li>
      <li
        v-if="!items.length"
        class="none"
        aria-hidden="true"
      >
        <ShopIcon name="bag" />
      </li>
    </ul>
    <div
      v-if="items.length > 1"
      class="thumbs"
    >
      <button
        v-for="(item, index) in items"
        :key="item.ref"
        type="button"
        :aria-label="item.kind === 'video' ? t('shop.product.video') : t('shop.product.photo', { title, number: index + 1 })"
        :aria-current="index === current || undefined"
        @click="show(index)"
      >
        <ShopImage
          v-if="item.kind === 'image' || item.poster"
          :image="item.kind === 'image' ? item : item.poster!"
          sizes="4rem"
          fill
          alt=""
        />
        <span
          v-if="item.kind === 'video'"
          class="mark"
        ><ShopIcon name="play" /></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.gallery { min-inline-size: 0; }
.track { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; border-radius: var(--radius); box-shadow: var(--shadow-raised); }
.track > li { position: relative; flex: 0 0 100%; overflow: hidden; scroll-snap-align: center; aspect-ratio: var(--image-ratio); background: var(--color-surface-sunken); }
.none { display: grid; place-items: center; color: var(--color-text-muted); }
.none .icon { inline-size: 4rem; block-size: 4rem; }
@media (min-width: 48rem) {
  .gallery[data-wide='true'] .track { gap: var(--space); border-radius: 0; box-shadow: none; }
  .gallery[data-wide='true'] .track > li { flex-basis: clamp(20rem, 46%, 36rem); border-radius: var(--radius); scroll-snap-align: start; }
}
@media (max-width: 47.99rem) {
  .track { margin-inline: calc(-1 * clamp(1rem, 3vw, 2rem)); border-radius: 0; }
  /* The name should follow on the first screen. Small units, so that nothing moves when the browser hides its bars. */
  .track > li { max-block-size: 50svh; }
}
.thumbs { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-block-start: 0.75rem; }
.thumbs button { position: relative; inline-size: 4rem; block-size: 4rem; overflow: hidden; padding: 0; border: 2px solid transparent; border-radius: min(var(--radius), 14px); background: var(--color-surface-sunken); cursor: pointer; transition: transform 150ms; }
.thumbs button:active { transform: scale(0.94); }
.thumbs [aria-current] { border-color: var(--color-text); }
.mark { position: absolute; inset: 0; display: grid; place-items: center; }
.mark .icon { padding: 0.25rem; border-radius: 50%; background: var(--color-surface-raised); color: var(--ink); }
</style>
