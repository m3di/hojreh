<script setup lang="ts">
import type { PublicImage } from '~~/server/operations/media/view'

/** A photo in the sizes that exist, with its small placeholder until it has loaded. It fills its box when `fill` is set. */
const props = withDefaults(defineProps<{
  image: PublicImage
  /** How wide it is shown, as in the `sizes` of an `<img>`. */
  sizes: string
  /** For the main image of a page: loads first instead of when it comes near. */
  eager?: boolean
  fill?: boolean
  /** Empty for a photo whose text stands beside it. */
  alt?: string
}>(), { alt: undefined })

const srcset = computed(() => props.image.sources.map(({ url, width }) => `${url} ${width}w`).join(', '))
// For browsers without `srcset`, and previews of the page.
const src = computed(() => (props.image.sources.find(source => source.width >= 640) ?? props.image.sources.at(-1))?.url)

const element = useTemplateRef('element')
const loaded = ref(false)
const style = computed(() => {
  const { placeholder, focus } = props.image
  return {
    ...placeholder && !loaded.value && { backgroundImage: `url(${placeholder})` },
    ...focus && { objectPosition: focusPosition(focus), backgroundPosition: focusPosition(focus) },
  }
})
onMounted(() => { if (element.value?.complete) loaded.value = true })
watch(() => props.image.ref, () => { loaded.value = false })
</script>

<template>
  <img
    ref="element"
    class="photo"
    :class="{ fill }"
    :src="src"
    :srcset="srcset"
    :sizes="sizes"
    :width="image.width"
    :height="image.height"
    :alt="alt ?? image.alt"
    :loading="eager ? 'eager' : 'lazy'"
    :fetchpriority="eager ? 'high' : undefined"
    decoding="async"
    :style="style"
    @load="loaded = true"
  >
</template>

<style scoped>
.photo { display: block; background-position: center; background-size: cover; }
.fill { inline-size: 100%; block-size: 100%; object-fit: cover; }
</style>
