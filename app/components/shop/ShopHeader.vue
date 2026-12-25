<script setup lang="ts">
import { categoryPath, homePath, productsPath, searchPath } from '#shared/paths'

const shop = useShop()
const route = useRoute()
const { t, pick, language } = useLanguage()
const header = computed(() => shop.value.variants.header)
const menu = useMenu()
const phoneBar = usePhoneBar()
const { canChoose } = useDisplayMode()
/** On phones the bar at the bottom opens the same menu. */
const menuClass = computed(() => ({ 'wide-only': !header.value.phoneMenuButton && phoneBar.value }))
const named = useLinkNames()
const links = computed(() => named(shop.value.links[language.value]?.header))
const drawer = useTemplateRef('drawer')
const { open: basketOpen } = useBasket()
/** Its code is only fetched when somebody first opens it. */
const basketUsed = ref(false)
watch(basketOpen, (value) => { basketUsed.value ||= value })

/** The open category with those above it, to unfold the menu there and mark the one at the top. */
const here = computed(() => menuPath(menu.value, String(route.params.slug ?? '')).map(item => item.ref))
const onCategory = computed(() => route.name === 'lang-category-slug')
const isHere = (ref: string) => onCategory.value && here.value.includes(ref)
</script>

<template>
  <header
    class="header"
    :data-height="header.height"
    :data-sticky="header.sticky"
    :data-menu="header.menuButton"
    :data-categories="header.categories"
  >
    <div class="wrap bar">
      <MenuButton
        v-if="header.menuButton === 'before-brand'"
        :class="menuClass"
        :labelled="header.menuLabel"
        @open="drawer?.open()"
      />
      <NuxtLink
        class="brand"
        :to="homePath(language)"
      >{{ pick(shop.settings.name) }}</NuxtLink>
      <MenuButton
        v-if="header.menuButton === 'after-brand'"
        :class="menuClass"
        :labelled="header.menuLabel"
        @open="drawer?.open()"
      />
      <nav
        v-if="header.categories === 'inline'"
        class="inline"
        :aria-label="t('shop.categories')"
      >
        <ShopLink
          v-for="item in menu"
          :key="item.ref"
          :to="categoryPath(language, item.slug)"
          :data="`categories/${encodeURIComponent(item.slug)}`"
          :data-here="isHere(item.ref) || undefined"
        >
          {{ item.name }}
        </ShopLink>
        <NuxtLink :to="productsPath(language)">{{ t('shop.products.all') }}</NuxtLink>
        <NuxtLink
          v-for="(item, index) in links"
          :key="`link-${index}`"
          :to="item.href"
        >{{ item.label }}</NuxtLink>
      </nav>
      <!-- Phones have no room for these: there they stand in the menu, which these headers always have. -->
      <nav
        v-else-if="header.categories === 'menu' && links.length"
        class="inline wide"
        :aria-label="t('shop.links')"
      >
        <NuxtLink
          v-for="(item, index) in links"
          :key="index"
          :to="item.href"
        >{{ item.label }}</NuxtLink>
      </nav>
      <div class="tools">
        <NuxtLink
          class="icon-button"
          :to="searchPath(language)"
          :aria-label="t('shop.search')"
        >
          <ShopIcon name="search" />
        </NuxtLink>
        <LazyDisplayModeButton v-if="header.modeButton && canChoose" />
        <BasketButton />
        <MenuButton
          v-if="header.menuButton === 'end'"
          :class="menuClass"
          :labelled="header.menuLabel"
          @open="drawer?.open()"
        />
      </div>
    </div>
    <nav
      v-if="header.categories === 'strip'"
      class="strip"
      :aria-label="t('shop.categories')"
    >
      <div class="wrap">
        <ShopLink
          v-for="item in menu"
          :key="item.ref"
          class="chip"
          :to="categoryPath(language, item.slug)"
          :data="`categories/${encodeURIComponent(item.slug)}`"
          :data-here="isHere(item.ref) || undefined"
        >
          {{ item.name }}
        </ShopLink>
        <NuxtLink
          class="chip"
          :to="productsPath(language)"
        >
          {{ t('shop.products.all') }}
        </NuxtLink>
        <NuxtLink
          v-for="(item, index) in links"
          :key="`link-${index}`"
          class="chip"
          :to="item.href"
        >
          {{ item.label }}
        </NuxtLink>
      </div>
    </nav>
  </header>
  <SideDrawer
    v-if="header.menuButton !== 'none' || shop.variants.mobileBar === 'tabs'"
    ref="drawer"
    :title="t('shop.categories')"
  >
    <nav :aria-label="t('shop.categories')">
      <NuxtLink
        class="all"
        :to="productsPath(language)"
      >{{ t('shop.products.all') }}</NuxtLink>
      <CategoryBranch
        :items="menu"
        :open="onCategory ? here : []"
      />
    </nav>
    <nav
      v-if="links.length"
      class="more"
      :aria-label="t('shop.links')"
    >
      <NuxtLink
        v-for="(item, index) in links"
        :key="index"
        :to="item.href"
      >{{ item.label }}</NuxtLink>
    </nav>
    <template #foot>
      <ShopPreferences />
    </template>
  </SideDrawer>
  <LazyBasketDrawer v-if="basketUsed" />
  <nav
    v-if="phoneBar"
    class="tabs"
    :aria-label="t('shop.shortcuts')"
  >
    <NuxtLink :to="homePath(language)"><ShopIcon name="home" />{{ t('shop.home') }}</NuxtLink>
    <button
      type="button"
      aria-haspopup="dialog"
      :data-here="onCategory || undefined"
      @click="drawer?.open()"
    >
      <ShopIcon name="grid" />{{ t('shop.categories') }}
    </button>
    <NuxtLink :to="searchPath(language)"><ShopIcon name="search" />{{ t('shop.search') }}</NuxtLink>
    <BasketButton labelled />
  </nav>
</template>

<style scoped>
.header {
  z-index: 10;
  border-block-end: 1px solid var(--color-border);
  background: var(--color-surface);
  box-shadow: var(--shadow-raised);
}
.header[data-height='compact'] { --bar: 3rem; --brand: 1.15rem; }
.header[data-height='regular'] { --bar: 4.25rem; --brand: 1.4rem; }
.header[data-height='tall'] { --bar: 5.5rem; --brand: 1.8rem; }
.header[data-sticky='true'] { position: sticky; inset-block-start: 0; }
@media (min-width: 48rem) {
  .header[data-height='tall'] { --bar: 7rem; --brand: 2.4rem; }
}

.bar { display: flex; align-items: center; gap: 0.5rem; block-size: var(--bar); }
.brand {
  flex: 0 1 auto;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-block: 0.35rem;
  font-family: var(--font-heading);
  font-size: var(--brand);
  font-weight: var(--heading-weight);
  line-height: 1.4;
  color: var(--color-text);
  text-decoration: none;
}
.tools { display: flex; align-items: center; margin-inline-start: auto; }

.inline { flex: 1 1 0; display: flex; gap: 0.15rem; min-inline-size: 8rem; overflow-x: auto; scrollbar-width: none; margin-inline-start: 0.25rem; }
.inline a {
  display: inline-flex;
  align-items: center;
  flex: none;
  min-block-size: 44px;
  padding-inline: 0.65rem;
  border-radius: var(--button-radius);
  color: var(--color-text);
  font-size: 0.95rem;
  white-space: nowrap;
  text-decoration: none;
}
.inline a[data-here], .inline a[aria-current] { background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.inline a:active { background: var(--color-surface-sunken); }
@media (max-width: 47.99rem) {
  .inline.wide, .bar .wide-only { display: none; }
  /* A long name keeps enough room to be read, and is cut with dots only beyond that. */
  .header[data-categories='inline'] .brand { flex-shrink: 0; max-inline-size: 7.5rem; }
}
/* On the narrowest phones the categories get a row of their own instead of a slit. */
@media (max-width: 22.49rem) {
  .header[data-categories='inline'] .bar { flex-wrap: wrap; row-gap: 0; block-size: auto; min-block-size: var(--bar); }
  .header[data-categories='inline'] .brand { max-inline-size: 9rem; }
  .header[data-categories='inline'] .inline { order: 1; flex-basis: 100%; }
}
@media (hover: hover) { .inline a:hover { text-decoration: underline; } }

.strip { border-block-start: 1px solid var(--color-border); overflow-x: auto; scrollbar-width: none; }
.strip .wrap { display: flex; gap: 0.5rem; inline-size: max-content; min-inline-size: min(75rem, 100% - 2 * clamp(1rem, 3vw, 2rem)); padding-block: 0.4rem; padding-inline: clamp(1rem, 3vw, 2rem); margin-inline: 0; }
.strip .chip { flex: none; }
.strip .chip[data-here] { border-color: var(--color-accent-soft); background: var(--color-accent-soft); color: var(--color-on-accent-soft); font-weight: 700; }
@media (min-width: 79rem) { .strip .wrap { margin-inline: auto; padding-inline: 0; } }

.all { display: flex; align-items: center; min-block-size: 48px; padding-inline: 0.5rem; margin-block-end: 0.5rem; border-block-end: 1px solid var(--color-border); font-weight: 700; color: var(--color-text); text-decoration: none; }

.more { display: grid; margin-block-start: 0.5rem; padding-block-start: 0.5rem; border-block-start: 1px solid var(--color-border); }
.more a { display: flex; align-items: center; min-block-size: 48px; padding-inline: 0.5rem; color: var(--color-text); text-decoration: none; }

.tabs { display: none; }
@media (max-width: 47.99rem) {
  .tabs {
    position: fixed;
    inset-block-end: 0;
    inset-inline: 0;
    z-index: 10;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    padding-block-end: env(safe-area-inset-bottom);
    border-block-start: 1px solid var(--color-border);
    background: var(--color-surface-raised);
  }
  .tabs > * {
    display: grid;
    justify-items: center;
    align-content: center;
    min-block-size: 56px;
    padding: 0.25rem;
    border: 0;
    background: none;
    color: var(--color-text-muted);
    font-size: 0.75rem;
    line-height: 1.5;
    text-decoration: none;
    cursor: pointer;
    transition: transform 150ms;
  }
  .tabs > *:active { transform: scale(0.94); }
  .tabs [aria-current], .tabs [data-here] { color: var(--color-text); font-weight: 700; }
}
</style>
