<script setup lang="ts">
/**
 * A window over the page, on phones a sheet from below. The browser keeps the keyboard inside, closes it with Escape and
 * gives the focus back. It stands outside the page's forms, so Enter in it never saves what is behind.
 */
const open = defineModel<boolean>({ required: true })
defineProps<{ title: string, wide?: boolean }>()
const { t } = useLanguage()
const element = useTemplateRef<HTMLDialogElement>('element')
const id = useId()

watch([open, element], ([isOpen]) => {
  const dialog = element.value
  if (!dialog) return
  if (isOpen && !dialog.open) dialog.showModal()
  if (!isOpen && dialog.open) dialog.close()
}, { flush: 'post' })

/** A tap beside the window closes it. The press must start there too, or marking text could close it. */
let pressedOutside = false
const isOutside = (event: MouseEvent) => event.target === element.value
function press(event: MouseEvent) {
  pressedOutside = isOutside(event)
}
function tap(event: MouseEvent) {
  if (isOutside(event) && pressedOutside) open.value = false
}
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="element"
      class="panel dialog"
      :class="{ wide }"
      :aria-labelledby="id"
      @close="open = false"
      @pointerdown="press"
      @click="tap"
    >
      <div
        v-if="open"
        class="body"
      >
        <header>
          <h2 :id="id">
            {{ title }}
          </h2>
          <button
            class="button button-icon"
            type="button"
            :aria-label="t('shop.menu.close')"
            @click="open = false"
          >
            <PanelIcon name="close" />
          </button>
        </header>
        <slot />
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.dialog {
  inline-size: 100%;
  max-inline-size: 100%;
  max-block-size: 92dvh;
  margin: auto 0 0;
  padding: 0;
  border: 0;
  border-radius: 18px 18px 0 0;
  background: var(--color-surface-raised);
  color: var(--color-text);
  box-shadow: var(--shadow-floating);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.body { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr); padding: 1rem; padding-block-end: max(1rem, env(safe-area-inset-bottom)); }
header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
@media (min-width: 40rem) {
  .dialog { inline-size: min(32rem, 100% - 2rem); margin: auto; border-radius: 18px; }
  .wide { inline-size: min(56rem, 100% - 2rem); }
  .body { padding: 1.25rem; }
}
@media (prefers-reduced-motion: no-preference) {
  .dialog[open] { animation: rise 180ms ease-out; }
  @keyframes rise { from { opacity: 0; transform: translateY(16px); } }
}
</style>
