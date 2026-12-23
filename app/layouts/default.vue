<template>
  <div class="shop">
    <ShopHeader />
    <main class="page">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.page { padding: var(--space); max-inline-size: 72rem; margin-inline: auto; }
</style>
