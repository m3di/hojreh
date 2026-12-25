<script setup lang="ts">
import type { NuxtError } from '#app'
import { homePath, productsPath } from '#shared/paths'

const props = defineProps<{ error: NuxtError }>()
const shop = useShop()
const route = useRoute()
const { language, dir, t } = useLanguage()
const { mode } = useDisplayMode()
const menu = useMenu()
const phoneBar = usePhoneBar()

// Without shop data the failure came before anything was loaded, message files included.
const ready = !!shop.value
const isPanel = isPanelPath(route.path)
const inShop = ready && !isPanel && !!menu.value.length
const home = isPanel ? '/panel' : homePath(language.value)
const message = ({ 404: 'shop.error.notFound', 410: 'shop.preview.expired' } as const)[props.error.statusCode ?? 500] ?? 'shop.error.other'
useHead({
  htmlAttrs: { 'lang': language, 'dir': dir, 'data-mode': mode },
  title: () => shop.value ? t(message) : String(props.error.statusCode),
  meta: [{ name: 'robots', content: 'noindex' }],
})

const go = (redirect: string) => clearError({ redirect })
</script>

<template>
  <div
    :class="{ shop: inShop }"
    :data-buttons="ready ? shop.style.buttons : undefined"
    :data-edge="inShop ? shop.style.bandEdge : undefined"
    :data-tabs="inShop && phoneBar"
  >
    <ShopHeader v-if="inShop" />
    <main class="error-page">
      <h1><bdi>{{ error.statusCode }}</bdi></h1>
      <template v-if="ready">
        <p>{{ t(message) }}</p>
        <div class="row">
          <button
            class="button"
            type="button"
            @click="go(home)"
          >
            {{ t('shop.error.back') }}
          </button>
          <button
            v-if="inShop"
            class="button button-quiet"
            type="button"
            @click="go(productsPath(language))"
          >
            {{ t('shop.products.all') }}
          </button>
        </div>
      </template>
    </main>
    <ShopFooter v-if="inShop" />
  </div>
</template>

<style scoped>
.error-page { display: grid; place-content: center; justify-items: center; min-block-size: 70dvh; padding: 1.5rem; text-align: center; }
.row { justify-content: center; }
</style>
