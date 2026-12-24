<script setup lang="ts">
import { basketPath } from '#shared/paths'

/** Puts a variant into the basket. Says that it is there only once the server has said so. */
const props = defineProps<{ variant: string, title: string, quantity?: number, look?: 'small' | 'round' }>()
const emit = defineEmits<{ added: [] }>()
const shop = useShop()
const { t, language } = useLanguage()
const { add, open } = useBasket()
const explain = useProblem()
const state = ref<'idle' | 'busy' | 'added'>('idle')
const problem = ref('')
/** On a card: the button itself says that it is done, so that nothing below moves. */
const onCard = computed(() => !!props.look)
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
    :class="look"
  >
    <button
      class="button"
      :class="{ 'button-quiet': look === 'small' }"
      type="button"
      :aria-label="onCard ? t('shop.basket.addThis', { title }) : undefined"
      :aria-busy="state === 'busy' || undefined"
      @click="press"
    >
      <ShopIcon :name="state === 'added' ? 'check' : onCard ? 'plus' : 'bag'" />
      <template v-if="look !== 'round'">
        {{ onCard && state === 'added' ? t('shop.basket.added') : t('shop.basket.add') }}
      </template>
    </button>
    <p role="status">
      <template v-if="problem">
        <span class="problem">{{ problem }}</span>
      </template>
      <template v-else-if="state === 'added'">
        <span :class="{ 'visually-hidden': onCard }">{{ t('shop.basket.added') }}</span>
        <NuxtLink
          v-if="!onCard"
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
/* Beside the price, with a problem on a line of its own below both. */
.round { display: contents; }
.round .button { position: relative; z-index: 2; flex: none; inline-size: 44px; min-block-size: 44px; padding: 0; border-color: var(--color-accent); border-radius: 50%; background: var(--color-accent); color: var(--color-on-accent); }
.round p { flex-basis: 100%; }
</style>
