<template>
  <div class="preferences">
    <LanguageLinks />
    <DisplayModeSelect />
  </div>
</template>

<style scoped>
.preferences { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.25rem; }
.preferences :deep(.field) { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0; }
.preferences > :deep(*) { min-inline-size: 0; max-inline-size: 100%; }
.preferences :deep(select) { min-inline-size: 0; max-inline-size: 100%; }
.preferences :deep(nav) { display: flex; gap: 1rem; }
/* A language's own name in the device's font: it should not bring a font file for one word. */
.preferences :deep(nav a) { font-family: system-ui, sans-serif; display: inline-flex; align-items: center; min-block-size: 44px; }
</style>
