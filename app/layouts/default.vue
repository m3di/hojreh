<script setup lang="ts">
const shop = useShop()
const { t } = useLanguage()
const phoneBar = usePhoneBar()
</script>

<!-- What the theme changes beyond colors and sizes is read from the attributes in base.css. -->
<template>
  <div
    class="shop"
    :data-buttons="shop.style.buttons"
    :data-edge="shop.style.bandEdge"
    :data-tabs="phoneBar"
  >
    <a
      class="skip-link"
      href="#main"
    >{{ t('shop.skip') }}</a>
    <NuxtRouteAnnouncer />
    <NuxtLoadingIndicator
      color="var(--color-primary-text)"
      :throttle="150"
    />
    <PreviewBanner v-if="shop.preview" />
    <ShopHeader />
    <!-- Only text inside: with scripts on, browsers do not read elements in there, and hydration would find a difference. -->
    <div class="wrap">
      <noscript>{{ t('shop.basket.needsScript') }}</noscript>
    </div>
    <main
      id="main"
      tabindex="-1"
    >
      <slot />
    </main>
    <ShopFooter />
  </div>
</template>

<style scoped>
.shop { display: flex; flex-direction: column; min-block-size: 100dvh; }
main { flex: 1; min-inline-size: 0; }
main:focus { outline: none; }
</style>
