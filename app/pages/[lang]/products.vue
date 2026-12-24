<script setup lang="ts">
import { countFilters } from '#shared/list-query'
import { homePath, productsPath } from '#shared/paths'

definePageMeta({ viewTransition: true })
const shop = useShop()
const { t, language } = useLanguage()
const { load } = useStorefront()
const { page, filters, busy, loadingMore, failed, change, more, moreAddress } = await useProductList(
  query => load<ProductsPageData>('products', { ...query, q: undefined }))

const absolute = useAbsolute()
usePageHead(() => ({
  title: t('shop.products.all'),
  paths: Object.fromEntries(shop.value.settings.languages.enabled.map(code => [code, productsPath(code)])),
  noindex: countFilters(filters.value) > 0 || !!filters.value.sort || !!filters.value.cursor,
  data: [breadcrumbData([
    { name: t('shop.home'), url: absolute(homePath(language.value)) },
    { name: t('shop.products.all'), url: absolute(productsPath(language.value)) },
  ])],
}))
</script>

<template>
  <div>
    <PageHead :title="t('shop.products.all')" />
    <div class="wrap">
      <ProductList
        :list="page.list"
        :facets="page.facets"
        :filters="filters"
        :busy="busy"
        :loading-more="loadingMore"
        :failed="failed"
        :more-address="moreAddress"
        @change="change"
        @more="more"
      >
        <template #empty>
          <p>{{ t('shop.products.none') }}</p>
        </template>
      </ProductList>
    </div>
  </div>
</template>
