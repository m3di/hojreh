<script setup lang="ts">
/** What a pointer takes hold of to drag. Hidden from the keyboard and from screen readers, which use the buttons beside it. */
</script>

<template>
  <span
    class="handle"
    data-drag-handle
    aria-hidden="true"
  ><PanelIcon name="drag" /></span>
</template>

<style scoped>
.handle { display: grid; flex: none; place-items: center; inline-size: 36px; block-size: 44px; color: var(--color-text-muted); }
</style>
