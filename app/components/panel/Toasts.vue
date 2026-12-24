<script setup lang="ts">
const { t } = useLanguage()
const { toasts, dismiss, done, failed } = useToast()

async function undo(id: number, work: () => Promise<unknown>) {
  dismiss(id)
  await work().then(() => done('panel.undone'), failed)
}
</script>

<template>
  <div
    class="toasts"
    aria-live="polite"
  >
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="toast"
        :class="toast.tone"
      >
        <PanelIcon :name="toast.tone === 'good' ? 'check' : 'warning'" />
        <span class="text">{{ t(toast.key, toast.values) }}</span>
        <button
          v-if="toast.undo"
          class="action"
          type="button"
          @click="undo(toast.id, toast.undo)"
        >
          {{ t('panel.undo') }}
        </button>
        <button
          class="action"
          type="button"
          :aria-label="t('shop.menu.close')"
          @click="dismiss(toast.id)"
        >
          <PanelIcon name="close" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toasts {
  position: fixed;
  z-index: 30;
  inset-block-end: calc(5rem + env(safe-area-inset-bottom));
  inset-inline: 1rem;
  display: grid;
  justify-items: center;
  gap: 0.5rem;
  pointer-events: none;
}
.toast {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  max-inline-size: 32rem;
  padding: 0.25rem 1rem;
  border-radius: 12px;
  background: var(--color-text);
  color: var(--color-surface);
  box-shadow: var(--shadow-floating);
  pointer-events: auto;
}
.bad { background: var(--color-danger); color: var(--color-on-danger); }
.text { padding-block: 0.5rem; overflow-wrap: anywhere; }
.action { display: grid; place-items: center; min-inline-size: 44px; min-block-size: 44px; padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
.toast-enter-active, .toast-leave-active { transition: opacity 180ms, transform 180ms; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(12px); }
</style>
