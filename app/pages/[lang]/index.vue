<script setup lang="ts">
const shop = useShop()
const { t, pick } = useLanguage()
const { data } = await useFetch('/api/storefront/pages/home')

useHead({ title: () => pick(shop.value.settings.name) })
</script>

<template>
  <div>
    <h1>{{ pick(shop.settings.name) }}</h1>
    <PageSections
      v-if="data?.sections.length"
      :sections="data.sections"
    />
    <p v-else>
      {{ t('shop.home.empty') }}
    </p>
  </div>
</template>
