<script setup lang="ts">
import { productPath } from '#shared/paths'
import type { ProductCard } from '~~/server/operations/catalog/listing'

const props = defineProps<{
  product: ProductCard
  sizes: string
  /** In the first row of a page, so its photo should not wait. */
  eager?: boolean
  layout?: 'card' | 'row'
}>()
const shop = useShop()
const { language, t } = useLanguage()
const photo = useTemplateRef('photo')
const hovered = ref(false)
const variant = computed(() => shop.value.variants.productCard)
const round = computed(() => shop.value.variants.cardButton === 'round')
/** Decided once on the server and handed to the browser, so that both draw the same. */
const today = shop.value.variants.newBadgeDays ? useState('today', () => new Date().toISOString().slice(0, 10)) : null
const isNew = computed(() => !!today && !!props.product.since
  && (Date.parse(today.value) - Date.parse(props.product.since)) / 86_400_000 < shop.value.variants.newBadgeDays)
const discount = computed(() => {
  const { compareAtPrice, price } = props.product
  return compareAtPrice ? Math.round((1 - price.from.amount / compareAtPrice.amount) * 100) : 0
})

/** Only with a mouse, so that a second photo is not loaded for everyone. */
const enter = (event: PointerEvent) => { if (event.pointerType === 'mouse') hovered.value = true }

onMounted(() => { if (photo.value) returnPhoto(props.product.ref, photo.value) })
</script>

<template>
  <article
    class="card"
    :data-variant="variant"
    :data-layout="layout ?? 'card'"
    :data-button="shop.variants.cardButton"
    @pointerenter="enter"
  >
    <div
      ref="photo"
      class="photo"
      :class="{ faded: product.availability === 'out' }"
    >
      <ShopImage
        v-if="product.image"
        :image="product.image"
        :sizes="sizes"
        :eager="eager"
        fill
        alt=""
      />
      <ShopImage
        v-if="hovered && product.secondImage"
        class="second"
        :image="product.secondImage"
        :sizes="sizes"
        fill
        alt=""
      />
      <span
        v-if="product.availability === 'out'"
        class="badge"
      >{{ t('shop.stock.out') }}</span>
      <span
        v-else-if="discount > 0"
        class="badge sale"
      >{{ t('shop.price.discount', { percent: discount }) }}</span>
      <span
        v-else-if="isNew"
        class="badge new"
      >{{ t('shop.product.new') }}</span>
    </div>
    <div class="text">
      <h3>
        <ShopLink
          :to="productPath(language, product.slug)"
          :data="`products/${encodeURIComponent(product.slug)}`"
          @click="photo && carryPhoto(product.ref, photo)"
        >
          {{ product.title }}
        </ShopLink>
      </h3>
      <span
        v-if="product.shortText"
        class="short"
      >{{ product.shortText }}</span>
      <SwatchDots :swatches="product.swatches" />
      <div class="end">
        <PriceText
          class="cost"
          :from="product.price.from"
          :to="product.price.to"
          :before="product.compareAtPrice"
        />
        <div
          v-if="product.availability !== 'out'"
          class="action"
        >
          <AddToBasket
            v-if="product.variant"
            :variant="product.variant"
            :title="product.title"
            :look="round ? 'round' : 'small'"
          />
          <!-- The card's own link leads there already, so this one is only for the eye. -->
          <span
            v-else-if="round"
            class="round"
            aria-hidden="true"
          ><ShopIcon name="next" /></span>
          <span
            v-else
            class="button button-quiet choose"
            aria-hidden="true"
          >{{ t('shop.basket.choose') }}</span>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card { position: relative; display: flex; flex-direction: column; block-size: 100%; transition: transform 150ms; }
.card:active { transform: scale(0.985); }
.photo { position: relative; display: block; overflow: hidden; aspect-ratio: var(--image-ratio); border-radius: var(--radius); background: var(--color-surface-sunken); box-shadow: var(--shadow-raised); }
.photo.faded :deep(img) { opacity: 0.55; }
.photo :deep(.second) { position: absolute; inset: 0; opacity: 0; transition: opacity 200ms; }
@media (hover: hover) { .card:hover .photo :deep(.second) { opacity: 1; } }

.text { display: flex; flex: 1; flex-direction: column; gap: 0.25rem; padding-block-start: calc(var(--space) * 0.75); }
h3 { margin: 0; font-family: var(--font-body); font-weight: 600; line-height: 1.6; }
h3 a { color: var(--color-text); text-decoration: none; }
/* The whole card leads to the product, while a screen reader hears only its name. */
h3 a::after { content: ''; position: absolute; inset: 0; z-index: 1; border-radius: var(--radius); }
h3 a:focus-visible { outline: none; }
h3 a:focus-visible::after { outline: 2px solid var(--color-focus); outline-offset: 2px; }
.short { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--color-text-muted); font-size: 0.875rem; line-height: 1.7; }
.cost { margin-block-start: auto; padding-block-start: 0.25rem; }
.action { margin-block-start: 0.4rem; }
/* Above the link that covers the card. */
.action .add { position: relative; z-index: 2; }
/* Only the round button stands beside the price. */
.card[data-button='full'] .end { display: contents; }
.card[data-button='round'] .end { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: flex-end; column-gap: 0.35rem; margin-block-start: auto; }
.card[data-button='round'] .cost { flex: 1 1 0; min-inline-size: min-content; align-self: center; }
.card[data-button='round'] .action { display: contents; }
.card[data-layout='row'][data-button='round'] .end { flex: none; margin-block-start: 0; }
.round { display: grid; place-items: center; flex: none; inline-size: 44px; block-size: 44px; border: 1px solid var(--color-border-control); border-radius: 50%; color: var(--color-text); }
.choose { inline-size: 100%; font-size: 0.875rem; font-weight: 600; }

.badge {
  position: absolute;
  inset-block-start: 0.6rem;
  inset-inline-start: 0.6rem;
  padding: 0.1rem 0.6rem;
  border-radius: var(--button-radius);
  background: var(--color-surface-raised);
  color: var(--ink);
  font-size: 0.8rem;
  font-weight: 700;
}
.badge.new { background: var(--color-accent); color: var(--color-on-accent); }
.badge.sale { background: var(--color-sale); color: var(--color-on-sale); }

.card[data-variant='framed'] { overflow: hidden; border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface-raised); box-shadow: var(--shadow-raised); }
.card[data-variant='framed'] .photo { border-radius: 0; box-shadow: none; }
.card[data-variant='framed'] .text { padding: calc(var(--space) * 0.75); }
.card[data-variant='framed'] h3 a::after { outline-offset: -3px; }

.card[data-layout='row'] { flex-direction: row; gap: var(--space); }
.card[data-layout='row'] .photo { flex: none; inline-size: clamp(7rem, 26%, 15rem); }
.card[data-layout='row'] .text { justify-content: center; }
.card[data-layout='row'] .cost { margin-block-start: 0; }
.card[data-layout='row'] h3 { font-size: 1.1rem; }
</style>
