<script setup lang="ts">
import { basketPath } from '#shared/paths'

/** Puts a variant into the basket. Says that it is there only once the server has said so. */
const props = defineProps<{ variant: string, title: string, quantity?: number, small?: boolean }>()
const emit = defineEmits<{ added: [] }>()
const shop = useShop()
const { t, language } = useLanguage()
const { add, open } = useBasket()
const explain = useProblem()
const state = ref<'idle' | 'busy' | 'added'>('idle')
const problem = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))
watch(() => props.variant, () => { problem.value = '' })

async function press() {
  if (state.value === 'busy') return
  state.value = 'busy'
  problem.value = ''
  try {
    await add(props.variant, props.quantity ?? 1)
    state.value = 'added'
    emit('added')
    clearTimeout(timer)
    timer = setTimeout(() => { state.value = 'idle' }, 4000)
    if (shop.value.variants.basket === 'drawer') open.value = true
  }
  catch (error) {
    state.value = 'idle'
    problem.value = explain(error)
  }
}
</script>

<template>
  <div
    class="add"
    :class="{ small }"
  >
    <button
      class="button"
      :class="{ 'button-quiet': small }"
      type="button"
      :aria-label="small ? t('shop.basket.addThis', { title }) : undefined"
      :aria-busy="state === 'busy' || undefined"
      @click="press"
    >
      <ShopIcon :name="state === 'added' ? 'check' : small ? 'plus' : 'bag'" />
      {{ small && state === 'added' ? t('shop.basket.added') : t('shop.basket.add') }}
    </button>
    <p role="status">
      <template v-if="problem">
        <span class="problem">{{ problem }}</span>
      </template>
      <template v-else-if="state === 'added'">
        <!-- On a card the button says it, so that nothing below moves. -->
        <span :class="{ 'visually-hidden': small }">{{ t('shop.basket.added') }}</span>
        <NuxtLink
          v-if="!small"
          :to="basketPath(language)"
        >{{ t('shop.basket.see') }}</NuxtLink>
      </template>
    </p>
  </div>
</template>

<style scoped>
.add { display: grid; gap: 0.25rem; min-inline-size: 0; }
.button { inline-size: 100%; min-block-size: 48px; font-weight: 700; }
.button[aria-busy] { opacity: 0.7; }
.button :deep(.icon) { inline-size: 1.25rem; block-size: 1.25rem; }
p { margin: 0; font-size: 0.875rem; }
p a { display: inline-flex; align-items: center; min-block-size: 44px; margin-inline-start: 0.25rem; }
.problem { color: var(--color-danger-text); }
.small .button { min-block-size: 44px; padding-inline: 0.5rem; font-size: 0.875rem; font-weight: 600; }
</style>
