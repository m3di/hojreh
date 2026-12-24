<script setup lang="ts">
import { categoryPath, homePath, productPath } from '#shared/paths'
import type { Language } from '#shared/languages'
import type { Money } from '#shared/money'

definePageMeta({ viewTransition: true })
const shop = useShop()
const route = useRoute()
const { t, language } = useLanguage()
const { load } = useStorefront()
const slug = String(route.params.slug)
const { hasNotes } = shop.value
const [{ data, error }, { data: notes }] = await Promise.all([
  useAsyncData(`product:${language.value}:${slug}`, () => load<ProductPageData>(`products/${encodeURIComponent(slug)}`)),
  // The same on every product, and a product without them is better than none.
  useAsyncData(`product-notes:${language.value}`, async () => hasNotes ? load<ProductNotes>('product-notes').catch(() => null) : null),
])
if (error.value || !data.value) showFailure(error.value)

const moved = data.value?.type === 'redirect' ? data.value.slug : null
if (moved) await navigateTo({ path: productPath(language.value, moved), query: route.query }, { redirectCode: 301, replace: true })

const found = computed(() => data.value?.type === 'product' ? data.value : null)
const product = computed(() => found.value?.product)
const chosen = ref(product.value && (product.value.variants.find(variant => variant.availability !== 'out') ?? product.value.variants[0])?.ref)
const variant = computed(() => product.value?.variants.find(item => item.ref === chosen.value))
/** Only after a choice: the gallery starts with the product's own first photo. */
const picked = ref(false)
const quantity = ref(1)
watch(chosen, () => {
  picked.value = true
  quantity.value = 1
})
const stacked = computed(() => shop.value.variants.productPage === 'stacked')
const crumbs = computed(() => product.value
  ? [
      { name: t('shop.home'), path: homePath(language.value) },
      ...product.value.path.map(item => ({ name: item.name, path: categoryPath(language.value, item.slug) })),
      { name: product.value.title },
    ]
  : [])
const paragraphs = computed(() => product.value?.description.split(/\n\s*\n/).filter(Boolean) ?? [])
const discount = computed(() => {
  const { price, compareAtPrice } = variant.value ?? {}
  return price && compareAtPrice ? Math.round((1 - price.amount / compareAtPrice.amount) * 100) : 0
})

const IN_STOCK = { 'in-stock': 'InStock', 'low': 'LimitedAvailability', 'out': 'OutOfStock' }
const offer = (price: Money, availability: keyof typeof IN_STOCK, url: string) => ({
  '@type': 'Offer', 'price': price.amount, 'priceCurrency': price.currency, 'availability': `https://schema.org/${IN_STOCK[availability]}`, url,
})

const absolute = useAbsolute()
usePageHead(() => {
  if (!product.value) return { title: '' }
  const { seo, slugs, media, title, shortText, description, variants, ref, options } = product.value
  const url = absolute(productPath(language.value, product.value.slug))
  const photos = media.flatMap(item => item.kind === 'image' ? absolute(item.sources.at(-1)!.url) : item.poster ? absolute(item.poster.sources.at(-1)!.url) : [])
  const text = seo.description || shortText || description.slice(0, 300)
  const about = { name: title, ...text ? { description: text } : {}, ...photos.length ? { image: photos } : {}, url }
  const name = (own: Record<string, string>) => options.map(option => option.values.find(value => value.key === own[option.key])?.label).filter(Boolean)
  const only = variants.length === 1 ? variants[0]! : null
  return {
    title: seo.title,
    description: text,
    paths: Object.fromEntries(Object.entries(slugs).map(([code, own]) => [code, productPath(code as Language, own)])),
    image: media.find(item => item.kind === 'image'),
    type: 'product' as const,
    data: [
      only || !variants.length
        ? { '@type': 'Product', ...about, 'sku': only?.sku ?? ref, ...only ? { offers: offer(only.price, only.availability, url) } : {} }
        : {
            '@type': 'ProductGroup',
            ...about,
            'productGroupID': ref,
            'variesBy': options.map(option => option.key === 'color' || option.key === 'size' ? `https://schema.org/${option.key}` : option.name),
            'hasVariant': variants.map(item => ({
              '@type': 'Product',
              'sku': item.sku ?? item.ref,
              'name': [title, ...name(item.options)].join(' '),
              ...item.image ? { image: absolute(item.image.sources.at(-1)!.url) } : photos[0] ? { image: photos[0] } : {},
              ...Object.fromEntries(options.filter(option => option.key === 'color' || option.key === 'size')
                .map(option => [option.key, option.values.find(value => value.key === item.options[option.key])?.label])),
              'offers': offer(item.price, item.availability, url),
            })),
          },
      breadcrumbData(crumbs.value.map(item => ({ name: item.name, url: 'path' in item && item.path ? absolute(item.path) : url }))),
    ],
  }
})
</script>

<template>
  <div>
    <template v-if="found && product">
      <div class="wrap">
        <BreadCrumbs :items="crumbs" />
        <article
          class="product"
          :data-layout="stacked ? 'stacked' : 'split'"
        >
          <ProductGallery
            class="gallery"
            :product="product.ref"
            :title="product.title"
            :media="product.media"
            :chosen="picked ? variant?.image ?? null : null"
            :wide="stacked"
          />
          <div class="buy">
            <h1>{{ product.title }}</h1>
            <p
              v-if="product.shortText"
              class="short"
            >
              {{ product.shortText }}
            </p>
            <div
              v-if="variant"
              class="cost"
              aria-live="polite"
            >
              <PriceText
                :from="variant.price"
                :before="variant.compareAtPrice"
              />
              <span
                v-if="discount > 0"
                class="off"
              >{{ t('shop.price.discount', { percent: discount }) }}</span>
            </div>
            <VariantPicker
              v-if="product.options.length"
              v-model="chosen"
              :options="product.options"
              :variants="product.variants"
            />
            <p
              class="stock"
              role="status"
              :data-stock="variant?.availability ?? 'out'"
            >
              {{ variant ? t(`shop.stock.${variant.availability}`) : t('shop.stock.none') }}
            </p>
            <!-- On phones a bar at the bottom, always in reach. -->
            <div
              v-if="variant && variant.availability !== 'out'"
              class="buy-bar"
            >
              <!-- The price above can be far down on a phone. A screen reader has heard it there. -->
              <PriceText
                class="bar-price"
                aria-hidden="true"
                :from="variant.price"
                :before="variant.compareAtPrice"
              />
              <QuantityStepper
                v-model="quantity"
                :label="t('shop.basket.quantity')"
              />
              <AddToBasket
                :variant="variant.ref"
                :title="product.title"
                :quantity="quantity"
                @added="quantity = 1"
              />
            </div>
            <LazyProductFacts
              v-if="notes?.facts.length"
              :facts="notes.facts"
            />
          </div>
          <div class="details">
            <section v-if="paragraphs.length">
              <h2>{{ t('shop.product.about') }}</h2>
              <p
                v-for="(paragraph, index) in paragraphs"
                :key="index"
              >
                {{ paragraph }}
              </p>
            </section>
            <section v-if="product.specifications.length">
              <h2>{{ t('shop.product.specifications') }}</h2>
              <dl>
                <div
                  v-for="(item, index) in product.specifications"
                  :key="index"
                >
                  <dt>{{ item.label }}</dt>
                  <dd>{{ item.value }}</dd>
                </div>
              </dl>
            </section>
            <LazyFoldList
              v-if="notes?.blocks.length"
              :items="notes.blocks"
            />
          </div>
        </article>
      </div>
      <section
        v-if="found.related.length"
        class="wrap related"
      >
        <SectionHeading :text="t('shop.product.related')" />
        <ProductGrid
          :products="found.related"
          layout="scroll"
        />
      </section>
    </template>
  </div>
</template>

<style scoped>
.product { display: grid; gap: calc(var(--space) * 1.5) clamp(1.5rem, 5vw, 4rem); }
.product > * { min-inline-size: 0; }
@media (min-width: 48rem) {
  .product[data-layout='split'] { grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); grid-template-rows: auto 1fr; }
  .product[data-layout='split'] .gallery { grid-row: 1 / 3; }
  .product[data-layout='stacked'] { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .product[data-layout='stacked'] .gallery { grid-column: 1 / -1; }
}
h1 { margin-block-end: 0.25em; overflow-wrap: anywhere; }
h2 { font-size: 1.2rem; }
.short { color: var(--color-text-muted); }
.cost { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; min-block-size: 2.75rem; margin-block-end: 1rem; font-size: 1.35rem; }
.off { padding: 0.1rem 0.6rem; border-radius: var(--button-radius); background: var(--color-sale); color: var(--color-on-sale); font-size: 0.8rem; font-weight: 700; }
.stock { min-block-size: 1.7em; margin: 0; font-weight: 600; }
.stock[data-stock='in-stock'] { color: var(--color-success-text); }
.stock[data-stock='low'] { color: var(--color-sale-text); }
.stock[data-stock='out'] { color: var(--color-text-muted); }
.buy-bar { display: flex; align-items: flex-start; gap: 0.75rem; margin-block-start: 1rem; }
.buy-bar .bar-price { display: none; }
.buy-bar :deep(.add) { flex: 1; max-inline-size: 22rem; }
.buy-bar :deep(.stepper button) { block-size: 46px; }
@media (max-width: 47.99rem) {
  .buy-bar { flex-wrap: wrap; row-gap: 0.35rem; position: fixed; inset-inline: 0; inset-block-end: var(--below, 0); z-index: 9; margin: 0; padding: 0.6rem 1rem calc(0.6rem + env(safe-area-inset-bottom)); border-block-start: 1px solid var(--color-border); background: var(--color-surface-raised); color: var(--ink); }
  .buy-bar .bar-price { display: flex; flex-basis: 100%; line-height: 1.5; }
}
.details { display: grid; align-content: start; gap: calc(var(--space) * 1.5); }
.details p { max-inline-size: 65ch; white-space: pre-line; overflow-wrap: anywhere; }
dl { margin: 0; }
dl div { display: grid; grid-template-columns: minmax(6rem, 30%) 1fr; gap: 1rem; padding-block: 0.6rem; border-block-end: 1px solid var(--color-border); }
dt { color: var(--color-text-muted); }
dd { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
.related { margin-block-start: var(--section-gap); }
</style>
