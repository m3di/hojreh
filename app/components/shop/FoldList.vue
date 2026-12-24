<script setup lang="ts">
/** Titles that open to show a text. The browser's own element: it works by keyboard, without script, and in a search on the page. */
const props = defineProps<{ items: { title: string, body: string }[], openFirst?: boolean }>()
const shown = computed(() => props.items.filter(item => item.title && item.body)
  .map(({ title, body }) => ({ title, paragraphs: body.split(/\n\s*\n/).filter(Boolean) })))
</script>

<template>
  <div class="folds">
    <details
      v-for="(item, index) in shown"
      :key="index"
      :open="openFirst && index === 0"
    >
      <summary>{{ item.title }}<ShopIcon name="down" /></summary>
      <p
        v-for="(paragraph, number) in item.paragraphs"
        :key="number"
      >
        {{ paragraph }}
      </p>
    </details>
  </div>
</template>

<style scoped>
details { border-block-end: 1px solid var(--color-border); }
[data-tone]:not([data-tone='plain'], [data-tone='sunken']) details { border-color: currentColor; }
summary { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-block-size: 52px; padding-block: 0.6rem; font-weight: 700; overflow-wrap: anywhere; cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary .icon { transition: transform 180ms; }
details[open] summary .icon { transform: rotate(180deg); }
p { max-inline-size: 65ch; margin-block-end: 0.9rem; white-space: pre-line; overflow-wrap: anywhere; }
</style>
