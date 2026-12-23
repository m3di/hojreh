<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const shop = useShop()
const { language, dir, t } = useLanguage()
const { mode } = useDisplayMode()

useHead({ htmlAttrs: { 'lang': language, 'dir': dir, 'data-mode': mode } })

// Without shop data the failure came before anything was loaded, message files included.
const ready = !!shop.value
const home = isPanelPath(useRoute().path) ? '/panel' : `/${language.value}`
const message = ({ 404: 'shop.error.notFound', 410: 'shop.preview.expired' } as const)[props.error.statusCode ?? 500] ?? 'shop.error.other'
const back = () => clearError({ redirect: home })
</script>

<template>
  <main class="error-page">
    <h1><bdi>{{ error.statusCode }}</bdi></h1>
    <template v-if="ready">
      <p>{{ t(message) }}</p>
      <button
        class="button"
        type="button"
        @click="back"
      >
        {{ t('shop.error.back') }}
      </button>
    </template>
  </main>
</template>

<style scoped>
.error-page { display: grid; place-content: center; justify-items: center; min-block-size: 100dvh; padding: 1.5rem; }
</style>
