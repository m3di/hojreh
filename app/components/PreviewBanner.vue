<script setup lang="ts">
/** Stands above the shop while a preview link is in use, so nobody takes the draft for the live shop. */
const { t } = useLanguage()
</script>

<template>
  <p class="preview">
    <span>{{ t('shop.preview.notice') }}</span>
    <a href="?preview=off">{{ t('shop.preview.end') }}</a>
  </p>
</template>

<style scoped>
.preview {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.25rem 1rem;
  margin: 0;
  padding: 0.5rem 1rem;
  background: var(--color-text);
  color: var(--color-surface);
  font-size: 0.875rem;
}
.preview a { color: inherit; }
</style>
