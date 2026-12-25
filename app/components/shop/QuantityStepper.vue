<script setup lang="ts">
import { localizeDigits } from '#shared/digits'

defineProps<{ label: string, most?: number, least?: number }>()
const value = defineModel<number>({ required: true })
const { t, language } = useLanguage()
</script>

<template>
  <div
    class="stepper"
    role="group"
    :aria-label="label"
  >
    <button
      type="button"
      :aria-label="t('shop.basket.less')"
      :disabled="value <= (least ?? 1)"
      @click="value--"
    >
      <ShopIcon name="minus" />
    </button>
    <output>{{ localizeDigits(String(value), language) }}</output>
    <button
      type="button"
      :aria-label="t('shop.basket.more')"
      :disabled="most !== undefined && value >= most"
      @click="value++"
    >
      <ShopIcon name="plus" />
    </button>
  </div>
</template>

<style scoped>
.stepper { display: inline-flex; align-items: center; flex: none; border: 1px solid var(--color-border-control); border-radius: var(--button-radius); background: var(--color-surface-raised); color: var(--ink); }
button { display: grid; place-items: center; inline-size: 44px; block-size: 42px; padding: 0; border: 0; border-radius: var(--button-radius); background: none; cursor: pointer; transition: transform 150ms; }
button:active:not(:disabled) { transform: scale(0.85); }
button:disabled { opacity: 0.35; cursor: default; }
button :deep(.icon) { inline-size: 1.1rem; block-size: 1.1rem; }
output { min-inline-size: 1.75rem; text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; }
</style>
