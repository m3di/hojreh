<script setup lang="ts">
const shop = useShop()
const { t, pick, language } = useLanguage()
const header = computed(() => shop.value.variants.header)
const drawer = useTemplateRef('drawer')
</script>

<template>
  <header
    class="header"
    :data-height="header.height"
    :data-sticky="header.sticky"
    :data-menu="header.menuButton"
  >
    <button
      v-if="header.menuButton !== 'none'"
      class="button button-quiet menu-button"
      type="button"
      @click="drawer?.showModal()"
    >
      <span aria-hidden="true">☰</span>
      <span class="visually-hidden">{{ t('shop.menu.open') }}</span>
    </button>
    <NuxtLink
      class="brand"
      :to="`/${language}`"
    >{{ pick(shop.settings.name) }}</NuxtLink>
    <!-- The catalog adds categories here (inline), below the row (strip) and in the drawer (menu). -->

    <dialog
      ref="drawer"
      class="drawer"
      :aria-label="t('shop.menu.title')"
    >
      <form method="dialog">
        <button class="button button-quiet">
          {{ t('shop.menu.close') }}
        </button>
      </form>
      <nav>
        <NuxtLink
          :to="`/${language}`"
          @click="drawer?.close()"
        >{{ t('shop.home') }}</NuxtLink>
      </nav>
      <LanguageLinks />
      <DisplayModeSelect />
    </dialog>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  gap: var(--space);
  min-block-size: var(--header-height);
  padding-inline: var(--space);
  border-block-end: 1px solid var(--color-border);
  background: var(--color-surface);
}
.header[data-height='compact'] { --header-height: 3.5rem; }
.header[data-height='regular'] { --header-height: 4.5rem; }
.header[data-height='tall'] { --header-height: 6.5rem; }
.header[data-sticky='true'] { position: sticky; inset-block-start: 0; z-index: 10; }

/* Source order is button then name; the other positions only move the button. */
.header[data-menu='after-brand'] .menu-button { order: 1; }
.header[data-menu='end'] .menu-button { order: 1; margin-inline-start: auto; }

.brand { font-family: var(--font-heading); font-size: 1.25rem; color: var(--color-text); text-decoration: none; }

.drawer {
  inset-block: 0;
  inset-inline: 0 auto;
  margin: 0;
  inline-size: min(20rem, 85vw);
  block-size: 100dvh;
  max-block-size: none;
  border: 0;
  padding: var(--space);
  background: var(--color-surface-raised);
  color: var(--color-text);
  box-shadow: var(--shadow-floating);
}
.drawer::backdrop { background: rgb(0 0 0 / 0.5); }
.drawer nav { margin-block: var(--space); }
</style>
