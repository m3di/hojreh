<script setup lang="ts">
/** The title of a list page, on the page or on a colored band as the theme says. */
defineProps<{ title: string, text?: string }>()
const shop = useShop()
</script>

<template>
  <div
    class="head"
    :class="{ band: shop.variants.pageHead === 'band' }"
    :data-tone="shop.variants.pageHead === 'band' ? 'accent-soft' : 'plain'"
  >
    <div class="wrap">
      <slot name="before" />
      <h1>{{ title }}</h1>
      <p v-if="text">
        {{ text }}
      </p>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.head { padding-block: calc(var(--space) * 1.25) calc(var(--space) * 1.25); }
.head.band { margin-block-end: calc(var(--space) * 1.5 + 22px); }
h1 { margin-block-end: 0.25em; }
p { max-inline-size: 65ch; margin-block-end: 0.75rem; white-space: pre-line; }
</style>
