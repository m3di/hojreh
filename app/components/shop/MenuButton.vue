<script setup lang="ts">
defineProps<{ labelled: boolean }>()
defineEmits<{ open: [] }>()
const { t } = useLanguage()
</script>

<template>
  <button
    class="menu-button"
    :class="labelled ? 'labelled' : 'icon-button'"
    type="button"
    aria-haspopup="dialog"
    :aria-label="t('shop.menu.open')"
    @click="$emit('open')"
  >
    <ShopIcon name="menu" />
    <span
      v-if="labelled"
      class="label"
    >{{ t('shop.categories') }}</span>
  </button>
</template>

<style scoped>
.labelled {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex: none;
  min-inline-size: 44px;
  min-block-size: 44px;
  padding-inline: 1rem;
  border: 0;
  border-radius: var(--button-radius);
  background: var(--color-accent);
  color: var(--color-on-accent);
  font-size: 0.95rem;
  white-space: nowrap;
  cursor: pointer;
  transition: transform 150ms;
}
.labelled:active { transform: scale(0.96); }
@media (max-width: 47.99rem) {
  .label { display: none; }
  .labelled { justify-content: center; padding-inline: 0.6rem; }
}
</style>
