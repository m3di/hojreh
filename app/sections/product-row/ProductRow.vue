<script setup lang="ts">
import type { SectionProps } from '../props'

defineProps<SectionProps<'product-row'>>()
const { pick, t } = useLanguage()
</script>

<template>
  <div class="wrap">
    <SectionHeading
      :text="pick(settings.heading)"
      :link="settings.showAll && data.href ? { href: data.href, label: t('shop.seeAll') } : null"
    />
    <ProductGrid
      :products="data.products"
      :layout="settings.layout"
      :eager="first ? 2 : 0"
    />
  </div>
</template>
