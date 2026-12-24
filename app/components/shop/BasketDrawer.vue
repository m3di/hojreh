<script setup lang="ts">
import { basketPath } from '#shared/paths'

/** The basket at the side of the page. Loaded when it is first needed, and then open at once. */
const { t, language } = useLanguage()
const { basket, open, refresh, problem } = useBasket()
const drawer = useTemplateRef('drawer')
const explain = useProblem()

async function show() {
  drawer.value?.open()
  // Set again from the start, so that the next tap opens it again.
  open.value = false
  try {
    await refresh()
  }
  catch (error) {
    problem.value = explain(error)
  }
}
onMounted(show)
watch(open, value => value && show())
</script>

<template>
  <SideDrawer
    ref="drawer"
    side="end"
    :title="t('shop.basket')"
  >
    <div
      v-if="!basket"
      class="empty"
      role="status"
    >
      {{ problem ?? t('shop.checkout.placing') }}
    </div>
    <BasketLines
      v-else-if="basket.lines.length"
      :basket="basket"
    />
    <p
      v-else
      class="empty"
    >
      {{ t('shop.basket.empty') }}
    </p>
    <template #foot>
      <template v-if="basket?.lines.length">
        <BasketSums :basket="basket" />
        <NuxtLink
          class="all"
          :to="basketPath(language)"
        >{{ t('shop.basket.see') }}</NuxtLink>
      </template>
    </template>
  </SideDrawer>
</template>

<style scoped>
.empty { padding-block: 3rem; text-align: center; color: var(--color-text-muted); }
.all { display: grid; place-items: center; min-block-size: 44px; color: var(--color-text); }
</style>
