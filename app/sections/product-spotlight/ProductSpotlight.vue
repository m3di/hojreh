<script setup lang="ts">
import { productPath } from '#shared/paths'
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'product-spotlight'>>()
const { pick, t, language } = useLanguage()
const chosen = ref(props.data.choices[0]?.key)
const choice = computed(() => props.data.choices.find(item => item.key === chosen.value) ?? props.data.choices[0])
/** The other photos load once somebody comes near the buttons, so that each switch is instant. */
const near = ref(false)
const photos = computed(() => {
  const { choices, image } = props.data
  if (!choices.length) return image ? [{ key: '', image }] : []
  return choices.filter(item => near.value || item.key === choice.value?.key)
})
const group = useId()
</script>

<template>
  <div
    class="band"
    :data-tone="settings.tone"
  >
    <div
      class="wrap inner"
      :data-side="settings.side"
    >
      <div class="stage">
        <ShopImage
          v-for="photo in photos"
          :key="photo.key"
          class="photo"
          :class="{ on: photo.key === (choice?.key ?? '') }"
          :image="photo.image"
          sizes="(min-width: 48rem) 34rem, 92vw"
          :eager="first"
          fill
          :alt="photo.key === (choice?.key ?? '') ? undefined : ''"
        />
      </div>
      <div>
        <h2>{{ pick(settings.heading) || data.product.title }}</h2>
        <p v-if="pick(settings.text) || data.product.shortText">
          {{ pick(settings.text) || data.product.shortText }}
        </p>
        <fieldset
          v-if="data.choices.length"
          @pointerenter="near = true"
          @focusin="near = true"
          @touchstart.passive="near = true"
        >
          <legend :class="{ 'visually-hidden': !data.optionName }">
            {{ data.optionName || data.product.title }}
          </legend>
          <label
            v-for="item in data.choices"
            :key="item.key"
          >
            <input
              v-model="chosen"
              type="radio"
              :name="group"
              :value="item.key"
              @change="near = true"
            >
            <span
              v-if="item.swatch"
              class="swatch"
              :style="{ background: item.swatch }"
            />
            <span>{{ item.label }}</span>
          </label>
        </fieldset>
        <div class="end">
          <span aria-live="polite">
            <template v-if="(choice ?? data.product).availability === 'out'">{{ t('shop.stock.out') }}</template>
            <PriceText
              v-else-if="choice?.price"
              :from="choice.price"
              :before="choice.compareAtPrice"
            />
            <PriceText
              v-else
              :from="data.product.price.from"
              :to="data.product.price.to"
            />
          </span>
          <ShopLink
            class="button"
            :to="productPath(language, data.product.slug)"
            :data="`products/${encodeURIComponent(data.product.slug)}`"
          >
            {{ t('shop.product.see') }}
          </ShopLink>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.inner { display: grid; gap: calc(var(--space) * 2); align-items: center; }
@media (min-width: 48rem) {
  .inner { grid-template-columns: 1fr 1fr; gap: clamp(2rem, 6vw, 5rem); }
  .inner[data-side='end'] .stage { order: 1; }
}
.stage { position: relative; overflow: hidden; aspect-ratio: 1; border-radius: var(--radius); background: var(--color-surface-sunken); }
.photo { position: absolute; inset: 0; opacity: 0; transition: opacity 220ms; }
.photo.on { opacity: 1; }
h2 { font-size: calc(clamp(1.6rem, 1.2rem + 2vw, 2.8rem) * var(--heading-scale)); }
fieldset { display: flex; flex-wrap: wrap; gap: 0.6rem; margin: 0 0 1.5rem; padding: 0; border: 0; }
legend { margin-block-end: 0.5rem; }
label { position: relative; display: inline-flex; align-items: center; gap: 0.5rem; min-block-size: 44px; padding-inline: 1rem; border: 2px solid var(--color-border-control); border-radius: var(--button-radius); cursor: pointer; transition: transform 150ms; }
label:active { transform: scale(0.96); }
input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
label:has(:checked) { border-color: var(--color-text); background: var(--color-text); color: var(--tone-fill, var(--color-surface)); }
label:has(:focus-visible) { outline: 2px solid var(--color-focus); outline-offset: 3px; }
.swatch { inline-size: 1.3rem; block-size: 1.3rem; border: 1px solid var(--color-border-control); border-radius: 50%; }
.end { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem 1.5rem; font-size: 1.15rem; }
</style>
