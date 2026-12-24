<script setup lang="ts">
import { categoryPath, searchPath } from '#shared/paths'

definePageMeta({ viewTransition: true })
const route = useRoute()
const router = useRouter()
const { t, language } = useLanguage()
const { load } = useStorefront()
const menu = useMenu()
const query = computed(() => String(route.query.q ?? '').trim())
const typed = ref(query.value)
watch(query, (value) => { typed.value = value })

const { page, filters, busy, loadingMore, failed, change, more, moreAddress } = await useProductList(async (address): Promise<ProductsPageData> => {
  const q = String(address.q ?? '').trim()
  return q ? load<ProductsPageData>('products', { ...address, q }) : { list: { products: [], total: 0, next: null }, facets: null }
})
const search = () => router.push({ path: route.path, query: typed.value.trim() ? { q: typed.value.trim() } : {} })

usePageHead(() => ({
  title: query.value ? t('shop.search.title', { query: query.value }) : t('shop.search'),
  noindex: true,
}))
</script>

<template>
  <div>
    <PageHead :title="t('shop.search')">
      <form
        class="form"
        role="search"
        :action="searchPath(language)"
        @submit.prevent="search"
      >
        <input
          v-model="typed"
          type="search"
          name="q"
          maxlength="200"
          enterkeyhint="search"
          autocomplete="off"
          dir="auto"
          :aria-label="t('shop.search.what')"
          :placeholder="t('shop.search.what')"
        >
        <button class="button">
          {{ t('shop.search.go') }}
        </button>
      </form>
    </PageHead>
    <div class="wrap">
      <ProductList
        v-if="query"
        :list="page.list"
        :facets="page.facets"
        :filters="filters"
        :busy="busy"
        :loading-more="loadingMore"
        :failed="failed"
        :more-address="moreAddress"
        search
        @change="change"
        @more="more"
      >
        <template #empty>
          <p role="status">
            {{ t('shop.search.none', { query }) }}
          </p>
        </template>
      </ProductList>
      <nav
        v-if="(!query || !page.list.total) && menu.length"
        class="row"
        :aria-label="t('shop.categories')"
      >
        <ShopLink
          v-for="item in menu"
          :key="item.ref"
          class="chip"
          :to="categoryPath(language, item.slug)"
        >
          {{ item.name }}
        </ShopLink>
      </nav>
    </div>
  </div>
</template>

<style scoped>
.form { display: flex; gap: 0.5rem; max-inline-size: 40rem; }
input { flex: 1; min-inline-size: 0; min-block-size: 48px; padding-inline: 1rem; border: 1px solid var(--ink-border); border-radius: var(--button-radius); background: var(--color-surface-raised); color: var(--ink); }
</style>
