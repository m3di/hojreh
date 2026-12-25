<script setup lang="ts">
/** A link that starts loading the next page's data when the visitor shows intent: resting on it, touching or focusing it. */
const props = defineProps<{
  to: string
  /** Path in the storefront's API, such as `products/red-mug`. */
  data?: string
}>()

const { prefetch } = useStorefront()
let timer: ReturnType<typeof setTimeout> | undefined
const now = () => { if (props.data) prefetch(props.data) }
const soon = (event: PointerEvent) => { if (event.pointerType === 'mouse') timer = setTimeout(now, 65) }
const never = () => clearTimeout(timer)
onBeforeUnmount(never)
</script>

<template>
  <NuxtLink
    :to="to"
    @pointerenter.passive="soon"
    @pointerleave.passive="never"
    @touchstart.passive="now"
    @focus="now"
  >
    <slot />
  </NuxtLink>
</template>
