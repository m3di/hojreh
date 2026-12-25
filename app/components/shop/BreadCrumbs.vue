<script setup lang="ts">
defineProps<{ items: { name: string, path?: string }[] }>()
const { t } = useLanguage()
</script>

<template>
  <nav :aria-label="t('shop.path')">
    <ol class="crumbs plain-list">
      <li
        v-for="(item, index) in items"
        :key="index"
      >
        <NuxtLink
          v-if="item.path"
          :to="item.path"
        >{{ item.name }}</NuxtLink>
        <span
          v-else
          aria-current="page"
        >{{ item.name }}</span>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.crumbs { display: flex; flex-wrap: wrap; font-size: 0.875rem; color: var(--color-text-muted); }
li { display: inline-flex; align-items: center; min-block-size: 2.25rem; }
/* After each name and not before it, so that no line starts with a slash. */
li:not(:last-child)::after { content: '/'; margin-inline: 0.5rem; opacity: 0.6; }
a { display: inline-flex; align-items: center; min-block-size: 2.25rem; color: inherit; text-decoration: none; }
a:hover { text-decoration: underline; }
</style>
