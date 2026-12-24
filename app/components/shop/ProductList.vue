<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { countFilters } from '#shared/list-query'
import type { ListQuery } from '#shared/list-query'
import type { Facets, ProductList } from '~~/server/operations/catalog/listing'

/** Filters, products and paging. The page that holds it owns the data: see `useProductList`. */
defineProps<{
  list: ProductList
  facets: Facets | null
  filters: ListQuery
  busy: boolean
  loadingMore: boolean
  failed: boolean
  moreAddress: (cursor: string) => RouteLocationRaw
  search?: boolean
}>()
defineEmits<{ change: [next: Partial<ListQuery>], more: [] }>()

const shop = useShop()
const { t } = useLanguage()
</script>

<template>
  <div>
    <ListFilters
      v-if="list.total || countFilters(filters)"
      :filters="filters"
      :facets="facets"
      :total="list.total"
      :search="search"
      @change="$emit('change', $event)"
    />
    <div
      class="results"
      :class="{ busy }"
      :aria-busy="busy"
    >
      <h2 class="visually-hidden">
        {{ t('shop.products') }}
      </h2>
      <ProductGrid
        v-if="list.products.length"
        :products="list.products"
        :layout="shop.variants.categoryPage"
        :eager="2"
      />
      <div
        v-else-if="countFilters(filters)"
        class="none"
      >
        <p>{{ t('shop.filter.none') }}</p>
        <button
          class="button"
          type="button"
          @click="$emit('change', { available: false, minPrice: undefined, maxPrice: undefined, options: {} })"
        >
          {{ t('shop.filter.clear') }}
        </button>
      </div>
      <slot
        v-else
        name="empty"
      />
    </div>
    <p role="alert">
      {{ failed ? t('shop.list.failed') : '' }}
    </p>
    <div
      v-if="list.next"
      class="more"
    >
      <!-- A real address, so that it also works without scripts and for search engines. -->
      <NuxtLink
        v-slot="{ href }"
        :to="moreAddress(list.next)"
        custom
      >
        <a
          class="button button-quiet"
          :href="href ?? undefined"
          rel="nofollow"
          :aria-busy="loadingMore"
          @click.exact.prevent="$emit('more')"
        >{{ t(loadingMore ? 'shop.list.loading' : 'shop.list.more') }}</a>
      </NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.results { transition: opacity 150ms; }
/* Only a wait that can be felt is shown, so quick answers do not flicker. */
.busy { opacity: 0.45; transition-delay: 150ms; }
.none { display: grid; justify-items: center; gap: 0.5rem; padding-block: calc(var(--space) * 3); text-align: center; }
.more { display: grid; justify-content: center; margin-block-start: calc(var(--space) * 1.5); }
.more .button { min-inline-size: 14rem; }
</style>
