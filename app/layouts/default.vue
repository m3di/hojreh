<script setup lang="ts">
const shop = useShop()
</script>

<template>
  <div class="shop">
    <PreviewBanner v-if="shop.preview" />
    <ShopHeader />
    <main class="page">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.page { padding: var(--space); max-inline-size: 72rem; margin-inline: auto; }
</style>
