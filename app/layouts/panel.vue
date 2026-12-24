<script setup lang="ts">
const staff = useStaff()
const { t, pick } = useLanguage()
const shop = useShop()
const waiting = useWaitingOrders()
const menuOpen = ref(false)
const drawer = useTemplateRef<HTMLDialogElement>('drawer')

watch(menuOpen, (open) => {
  if (open) drawer.value?.showModal()
  else drawer.value?.close()
})
countWaitingApprovals()
countWaitingOrders()
/** On a phone the menu is closed most of the time, so its button says that somebody's money needs care. */
const warnings = computed(() => (waiting.value?.attention ?? 0) + (waiting.value?.unknownPayments ?? 0))
</script>

<template>
  <div
    class="panel"
    :class="staff ? 'with-menu' : 'alone'"
  >
    <a
      href="#main"
      class="skip"
    >{{ t('panel.skip') }}</a>
    <header class="bar">
      <button
        v-if="staff"
        class="button button-icon menu-button"
        type="button"
        :aria-label="warnings ? `${t('shop.menu.open')}. ${t('panel.nav.warnings', { count: warnings })}` : t('shop.menu.open')"
        @click="menuOpen = true"
      >
        <PanelIcon name="menu" />
        <span
          v-if="warnings"
          class="mark"
        />
      </button>
      <strong class="grow name"><bdi>{{ pick(shop.settings.name) }}</bdi></strong>
      <a
        href="/"
        target="_blank"
        class="button button-quiet"
      ><PanelIcon name="view" />{{ t('panel.viewShop') }}</a>
    </header>

    <aside
      v-if="staff"
      class="side"
    >
      <PanelNav />
      <PanelAccount />
    </aside>
    <dialog
      v-if="staff"
      ref="drawer"
      class="drawer"
      :aria-label="t('panel.nav')"
      @close="menuOpen = false"
      @click="$event.target === drawer && (menuOpen = false)"
    >
      <div class="drawer-body">
        <button
          class="button button-icon"
          type="button"
          :aria-label="t('shop.menu.close')"
          @click="menuOpen = false"
        >
          <PanelIcon name="close" />
        </button>
        <PanelNav @follow="menuOpen = false" />
        <PanelAccount @follow="menuOpen = false" />
      </div>
    </dialog>

    <main
      id="main"
      class="main"
      tabindex="-1"
    >
      <slot />
      <PanelAccount v-if="!staff" />
    </main>

    <PanelToasts />
    <PanelConfirm />
    <PanelSignInAgain />
  </div>
</template>

<style src="~/assets/panel.css"></style>

<style scoped>
.panel { min-block-size: 100dvh; }
.bar {
  position: sticky;
  z-index: 10;
  inset-block-start: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-block-size: 60px;
  padding-inline: 1rem;
  border-block-end: 1px solid var(--color-border);
  background: var(--color-surface-raised);
}
.bar .button { flex: none; white-space: nowrap; }
.menu-button { position: relative; }
.mark { position: absolute; inset-block-start: 6px; inset-inline-end: 6px; inline-size: 12px; block-size: 12px; border: 2px solid var(--color-surface-raised); border-radius: 50%; background: var(--color-danger); }
.name { flex-basis: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.main { display: block; inline-size: 100%; max-inline-size: 62rem; margin-inline: auto; padding: 1rem 1rem 2rem; }
.main:focus { outline: none; }
.alone .main { display: grid; gap: 2rem; max-inline-size: 30rem; }

.side { display: none; }
.drawer {
  inline-size: min(20rem, 88vw);
  max-inline-size: none;
  block-size: 100dvh;
  max-block-size: none;
  margin: 0;
  margin-inline-end: auto;
  padding: 0;
  border: 0;
  background: var(--color-surface-raised);
  color: var(--color-text);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.drawer::backdrop { background: rgb(0 0 0 / 0.45); }
.drawer-body { display: grid; gap: 1rem; padding: 0.5rem 0.75rem 1.5rem; }

@media (min-width: 64rem) {
  .with-menu { display: grid; grid-template-columns: 16rem minmax(0, 1fr); grid-template-rows: auto 1fr; }
  .with-menu .bar { grid-column: 1 / -1; }
  .menu-button { display: none; }
  .side {
    position: sticky;
    inset-block-start: 60px;
    display: grid;
    align-content: space-between;
    gap: 2rem;
    block-size: calc(100dvh - 60px);
    padding: 1rem 0.75rem;
    border-inline-end: 1px solid var(--color-border);
    background: var(--color-surface-raised);
    overflow-y: auto;
  }
  .main { padding: 1.5rem 2rem 3rem; }
}

.skip { position: absolute; z-index: 40; inset-block-start: -100px; inset-inline-start: 1rem; padding: 0.75rem 1rem; background: var(--color-surface-raised); }
.skip:focus { inset-block-start: 0.5rem; }

@media print {
  .bar, .side, .drawer, .skip { display: none; }
  .panel .main { padding: 0; }
}

@media (prefers-reduced-motion: no-preference) {
  .drawer[open] { animation: slide 200ms ease-out; }
  .drawer:dir(rtl)[open] { animation-name: slide-rtl; }
  @keyframes slide { from { transform: translateX(-100%); } }
  @keyframes slide-rtl { from { transform: translateX(100%); } }
}
</style>
