<script setup lang="ts">
import { productPath } from '#shared/paths'
import type { Basket } from '~/composables/useBasket'

defineProps<{ basket: Basket }>()
const { t, language, money } = useLanguage()
const { set, accept, busy, problem } = useBasket()
</script>

<template>
  <div>
    <p
      class="problem"
      role="alert"
    >
      {{ problem ?? '' }}
    </p>
    <div
      v-if="basket.changed"
      class="notice"
      role="status"
    >
      <p>{{ t('shop.basket.changed') }}</p>
      <button
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="accept"
      >
        {{ t('shop.basket.accept') }}
      </button>
    </div>
    <ul class="plain-list">
      <li
        v-for="line in basket.lines"
        :key="line.variant"
        :class="{ gone: line.quantity === 0 }"
      >
        <span class="photo">
          <ShopImage
            v-if="line.image"
            :image="line.image"
            sizes="80px"
            fill
            alt=""
          />
        </span>
        <div class="about">
          <NuxtLink
            v-if="line.slug"
            class="title"
            :to="productPath(language, line.slug)"
          >{{ line.title }}</NuxtLink>
          <span
            v-else
            class="title"
          >{{ line.title }}</span>
          <span
            v-if="line.options.length"
            class="small"
          >{{ line.options.map(option => option.label).join(language === 'fa' ? '، ' : ', ') }}</span>
          <span
            v-for="change in line.changes"
            :key="change.type"
            class="small change"
          >
            <template v-if="change.type === 'gone'">{{ t('shop.basket.changed.gone') }}</template>
            <template v-else-if="change.type === 'quantity'">{{ t('shop.basket.changed.quantity', { count: change.before }) }}</template>
            <template v-else>{{ t('shop.basket.changed.price', { price: money(change.before) }) }}</template>
          </span>
          <div class="numbers">
            <QuantityStepper
              v-if="line.quantity > 0"
              :model-value="line.quantity"
              :most="line.most"
              :label="t('shop.basket.quantityOf', { title: line.title })"
              @update:model-value="value => set(line, value)"
            />
            <button
              class="remove"
              type="button"
              :aria-label="t('shop.basket.removeThis', { title: line.title })"
              @click="set(line, 0)"
            >
              {{ t('shop.basket.remove') }}
            </button>
            <b
              v-if="line.quantity > 0"
              class="cost"
              :class="{ stale: busy }"
            ><bdi>{{ money(line.total) }}</bdi></b>
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.problem { margin: 0; color: var(--color-danger-text); }
.problem:not(:empty) { margin-block-end: 0.75rem; }
.notice { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; margin-block-end: 0.75rem; padding: 0.75rem 1rem; border-radius: var(--radius); background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.notice p { margin: 0; }
.notice .button { border-color: currentColor; color: inherit; }
li { display: grid; grid-template-columns: 5rem minmax(0, 1fr); gap: 0.9rem; padding-block: 0.9rem; border-block-end: 1px solid var(--color-border); }
.photo { position: relative; overflow: hidden; aspect-ratio: 1; block-size: 5rem; border-radius: var(--radius); background: var(--color-surface-sunken); }
.about { display: grid; align-content: start; gap: 0.15rem; }
.title { overflow-wrap: anywhere; color: var(--color-text); font-weight: 600; line-height: 1.6; text-decoration: none; }
.small { color: var(--color-text-muted); font-size: 0.875rem; }
.change { color: var(--color-sale-text); }
.numbers { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem 0.5rem; margin-block-start: 0.4rem; }
.remove { min-block-size: 44px; padding-inline: 0.5rem; border: 0; background: none; color: var(--color-text-muted); font-size: 0.875rem; text-decoration: underline; text-underline-offset: 0.3em; cursor: pointer; }
.cost { margin-inline-start: auto; transition: opacity 150ms; }
.stale { opacity: 0.45; }
.gone .photo, .gone .title { opacity: 0.55; }
</style>
