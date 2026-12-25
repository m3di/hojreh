<script setup lang="ts">
import { countFilters } from '#shared/list-query'
import { categoryPath, homePath, productsPath } from '#shared/paths'
import type { Language } from '#shared/languages'

definePageMeta({ viewTransition: true })
const route = useRoute()
const { t, language } = useLanguage()
const { load } = useStorefront()
const slug = String(route.params.slug)
const { page, filters, busy, loadingMore, failed, change, more, moreAddress } = await useProductList(
  query => load<CategoryPageData>(`categories/${encodeURIComponent(slug)}`, query))

const moved = page.value.type === 'redirect' ? page.value.slug : null
if (moved) await navigateTo({ path: categoryPath(language.value, moved), query: route.query }, { redirectCode: 301, replace: true })

const found = computed(() => page.value.type === 'category' ? page.value : null)
const category = computed(() => found.value?.category)
const above = computed(() => category.value?.path.slice(0, -1) ?? [])

const absolute = useAbsolute()
usePageHead(() => {
  if (!category.value) return { title: '' }
  const { seo, slugs, path, image } = category.value
  return {
    title: seo.title,
    description: seo.description || category.value.description.slice(0, 300),
    paths: Object.fromEntries(Object.entries(slugs).map(([code, own]) => [code, categoryPath(code as Language, own)])),
    noindex: countFilters(filters.value) > 0 || !!filters.value.sort || !!filters.value.cursor,
    image,
    data: [breadcrumbData([
      { name: t('shop.home'), url: absolute(homePath(language.value)) },
      ...path.map(item => ({ name: item.name, url: absolute(categoryPath(language.value, item.slug)) })),
    ])],
  }
})
</script>

<template>
  <div>
    <template v-if="found && category">
      <PageHead
        :title="category.name"
        :text="category.description"
      >
        <template #before>
          <BreadCrumbs
            :items="[
              { name: t('shop.home'), path: homePath(language) },
              ...above.map(item => ({ name: item.name, path: categoryPath(language, item.slug) })),
              { name: category.name },
            ]"
          />
        </template>
        <nav
          v-if="category.children.length"
          class="below"
          :aria-label="t('shop.category.below')"
        >
          <ShopLink
            v-for="child in category.children"
            :key="child.ref"
            class="chip"
            :to="categoryPath(language, child.slug)"
            :data="`categories/${encodeURIComponent(child.slug)}`"
          >
            <img
              v-if="child.image"
              :src="child.image.sources[0]?.url"
              alt=""
              width="32"
              height="32"
              :style="{ objectPosition: focusPosition(child.image.focus) }"
            >
            {{ child.name }}
          </ShopLink>
        </nav>
      </PageHead>
      <div class="wrap">
        <ProductList
          :list="found.list"
          :facets="found.facets"
          :filters="filters"
          :busy="busy"
          :loading-more="loadingMore"
          :failed="failed"
          :more-address="moreAddress"
          @change="change"
          @more="more"
        >
          <template #empty>
            <div class="soon">
              <p>{{ t('shop.category.empty') }}</p>
              <NuxtLink
                class="button"
                :to="productsPath(language)"
              >{{ t('shop.products.all') }}</NuxtLink>
            </div>
          </template>
        </ProductList>
      </div>
    </template>
  </div>
</template>

<style scoped>
.below { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-block-start: 0.5rem; }
.below img { inline-size: 2rem; block-size: 2rem; margin-inline-start: -0.5rem; border-radius: var(--button-radius); object-fit: cover; }
.soon { display: grid; justify-items: center; padding-block: calc(var(--space) * 3); text-align: center; }
</style>
