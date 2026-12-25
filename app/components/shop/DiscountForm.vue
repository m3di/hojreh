<script setup lang="ts">
import type { Basket } from '~/composables/useBasket'

const props = defineProps<{ basket: Basket }>()
const { t } = useLanguage()
const { discount, busy } = useBasket()
const explain = useProblem()
const code = ref('')
const id = useId()
const failed = ref('')
/** A code that worked when it was entered can stop working, such as when things are taken out. */
const message = computed(() => failed.value || (props.basket.discount?.problem
  ? explain({ data: { error: { code: 'conflict', message: '', details: { reason: `discount_${props.basket.discount.problem}` } } } })
  : ''))

async function use(value: string | null) {
  failed.value = ''
  try {
    await discount(value)
    code.value = ''
  }
  catch (error) {
    failed.value = explain(error)
  }
}
</script>

<template>
  <div>
    <div
      v-if="basket.discount"
      class="used"
    >
      <span>{{ t('shop.basket.discount', { code: basket.discount.code }) }}</span>
      <button
        class="icon-button"
        type="button"
        :aria-label="t('shop.discount.remove')"
        :disabled="busy"
        @click="use(null)"
      >
        <ShopIcon name="close" />
      </button>
    </div>
    <form
      v-else
      class="form"
      @submit.prevent="code.trim() && use(code)"
    >
      <label :for="id">{{ t('shop.discount.have') }}</label>
      <input
        :id="id"
        v-model="code"
        maxlength="40"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        enterkeyhint="done"
        dir="auto"
        :aria-invalid="!!failed || undefined"
        :aria-describedby="`${id}-problem`"
      >
      <button
        class="button button-quiet"
        :disabled="busy"
      >
        {{ t('shop.discount.use') }}
      </button>
    </form>
    <p
      :id="`${id}-problem`"
      class="problem"
      role="alert"
    >
      {{ message }}
    </p>
  </div>
</template>

<style scoped>
.form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.25rem 0.5rem; }
label { grid-column: 1 / -1; color: var(--color-text-muted); font-size: 0.9rem; }
input { min-inline-size: 0; min-block-size: 44px; padding-inline: 0.75rem; border: 1px solid var(--color-border-control); border-radius: var(--radius); background: var(--color-surface-raised); color: var(--ink); }
.used { display: flex; align-items: center; justify-content: space-between; padding-inline-start: 0.75rem; border: 1px dashed var(--color-border-control); border-radius: var(--radius); }
.problem { margin: 0.25rem 0 0; color: var(--color-danger-text); font-size: 0.9rem; }
.problem:empty { margin: 0; }
</style>
