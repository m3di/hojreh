<script setup lang="ts">
/** A panel that slides in from one side over the page. The browser handles focus and the Escape key. */
withDefaults(defineProps<{ title: string, side?: 'start' | 'end' }>(), { side: 'start' })

const { t } = useLanguage()
const route = useRoute()
const dialog = useTemplateRef('dialog')
const open = () => dialog.value?.showModal()
const close = () => dialog.value?.close()
defineExpose({ open, close })

watch(() => route.path, close)
/** A link can lead to the page that is already open, or only change its filters. A click for a new tab leaves it open. */
function followed(event: MouseEvent) {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return
  if ((event.target as Element).closest('a')) close()
}
</script>

<template>
  <dialog
    ref="dialog"
    class="drawer"
    :data-side="side"
    :aria-label="title"
    @click.self="close"
  >
    <div
      class="inside"
      @click="followed"
    >
      <div class="head">
        <h2>{{ title }}</h2>
        <button
          class="icon-button"
          type="button"
          :aria-label="t('shop.menu.close')"
          @click="close"
        >
          <ShopIcon name="close" />
        </button>
      </div>
      <div class="body">
        <slot />
      </div>
      <div
        v-if="$slots.foot"
        class="foot"
      >
        <slot name="foot" />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.drawer {
  inset-block: 0;
  inset-inline: 0 auto;
  margin: 0;
  inline-size: min(24rem, 88vw);
  block-size: 100dvh;
  max-block-size: none;
  border: 0;
  padding: 0;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-floating);
}
.drawer[data-side='end'] { inset-inline: auto 0; --from: 1; }
.drawer[open] { animation: slide 200ms ease-out; }
.drawer::backdrop { background: rgb(0 0 0 / 0.5); }
@keyframes slide {
  from { transform: translateX(calc(var(--from, -1) * var(--inline) * 100%)); }
}
.inside { display: flex; flex-direction: column; block-size: 100%; }
.head { display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 1rem; border-block-end: 1px solid var(--color-border); }
.head h2 { margin: 0; font-size: 1.15rem; }
.body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 1rem; }
.foot { padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom)); border-block-start: 1px solid var(--color-border); }
</style>
