<script setup lang="ts">
import { localizeDigits } from '#shared/digits'
import { categoryPath, findOrderPath, homePath, productsPath, searchPath } from '#shared/paths'
import { socialLinks } from '#shared/social'

const shop = useShop()
const { t, pick, language } = useLanguage()
const menu = useMenu()
const named = useLinkNames()
const links = computed(() => named(shop.value.links[language.value]?.footer))
/** The shop's own columns stand in place of ours. */
const own = computed(() => (shop.value.links[language.value]?.columns ?? []).map(column => ({ ...column, links: named(column.links) })))
const seals = computed(() => shop.value.links[language.value]?.seals ?? [])
const about = computed(() => pick(shop.value.variants.footerText) || pick(shop.value.settings.description))
const contact = computed(() => shop.value.settings.contact)
const address = computed(() => pick(contact.value.address))
const hours = computed(() => pick(contact.value.hours))
const social = computed(() => socialLinks(contact.value.social))
const columns = computed(() => shop.value.variants.footer === 'columns')
</script>

<template>
  <footer
    class="footer"
    data-tone="sunken"
    :data-variant="shop.variants.footer"
  >
    <div class="wrap parts">
      <div class="about">
        <strong class="name">{{ pick(shop.settings.name) }}</strong>
        <p v-if="about">
          {{ about }}
        </p>
      </div>
      <address
        v-if="contact.phone || contact.email || address || hours || social.length"
        class="contact"
      >
        <h2 v-if="columns">
          {{ t('shop.contact') }}
        </h2>
        <a
          v-if="contact.phone"
          :href="`tel:${contact.phone.replace(/[^\d+]/g, '')}`"
          :aria-label="`${t('shop.contact.phone')}: ${contact.phone}`"
        ><bdi dir="ltr">{{ localizeDigits(contact.phone, language) }}</bdi></a>
        <a
          v-if="contact.email"
          :href="`mailto:${contact.email}`"
        ><bdi dir="ltr">{{ contact.email }}</bdi></a>
        <p v-if="address">
          {{ address }}
        </p>
        <p v-if="hours">
          <span class="visually-hidden">{{ t('shop.contact.hours') }}: </span>{{ hours }}
        </p>
        <a
          v-for="item in social"
          :key="item.id"
          :href="item.href"
          rel="me noopener"
        >{{ t(`shop.social.${item.id}`) }}</a>
      </address>
      <nav
        v-if="columns && menu.length && !own.length"
        :aria-labelledby="'footer-categories'"
      >
        <h2 id="footer-categories">
          {{ t('shop.categories') }}
        </h2>
        <ShopLink
          v-for="item in menu.slice(0, 10)"
          :key="item.ref"
          :to="categoryPath(language, item.slug)"
        >
          {{ item.name }}
        </ShopLink>
      </nav>
      <nav
        v-if="!own.length"
        :aria-labelledby="columns ? 'footer-shop' : undefined"
      >
        <h2
          v-if="columns"
          id="footer-shop"
        >
          {{ t('shop.shop') }}
        </h2>
        <NuxtLink :to="homePath(language)">{{ t('shop.home') }}</NuxtLink>
        <NuxtLink :to="productsPath(language)">{{ t('shop.products.all') }}</NuxtLink>
        <NuxtLink :to="searchPath(language)">{{ t('shop.search') }}</NuxtLink>
        <NuxtLink :to="findOrderPath(language)">{{ t('shop.order.track') }}</NuxtLink>
      </nav>
      <nav
        v-for="(column, place) in own"
        :key="`own-${place}`"
        :aria-label="column.title || t('shop.links')"
      >
        <h2 v-if="columns && column.title">
          {{ column.title }}
        </h2>
        <NuxtLink
          v-for="(item, index) in column.links"
          :key="index"
          :to="item.href"
        >{{ item.label }}</NuxtLink>
      </nav>
      <nav
        v-if="links.length"
        :aria-labelledby="columns ? 'footer-links' : undefined"
        :aria-label="columns ? undefined : t('shop.links')"
      >
        <h2
          v-if="columns"
          id="footer-links"
        >
          {{ t('shop.links') }}
        </h2>
        <NuxtLink
          v-for="(item, index) in links"
          :key="index"
          :to="item.href"
        >{{ item.label }}</NuxtLink>
      </nav>
      <LazyTrustSeals
        v-if="seals.length"
        :seals="seals"
      />
      <ShopPreferences />
    </div>
  </footer>
</template>

<style scoped>
.footer { margin-block-start: var(--section-gap); padding-block: calc(var(--space) * 2.5) calc(var(--space) * 2.5 + var(--room, 0px)); }
.name { font-family: var(--font-heading); font-size: 1.3rem; }
.about p { margin-block: 0.25rem 0; max-inline-size: 40ch; white-space: pre-line; }
/* Long texts from the settings must not widen the page. */
.contact { font-style: normal; overflow-wrap: anywhere; }
.contact p { margin: 0; max-inline-size: 40ch; white-space: pre-line; }
.contact a, nav a { display: inline-flex; align-items: center; min-block-size: 44px; color: var(--color-text); text-decoration: none; }
.contact a:hover, nav a:hover { text-decoration: underline; }

.footer[data-variant='simple'] .parts { display: grid; justify-items: center; gap: 0.5rem; text-align: center; }
.footer[data-variant='simple'] :deep(.seals) { justify-content: center; margin-block: 0.5rem; }
.footer[data-variant='simple'] nav { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 1.25rem; }

.footer[data-variant='columns'] .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: calc(var(--space) * 2) var(--space); }
.footer[data-variant='columns'] .contact > a, .footer[data-variant='columns'] nav > a { display: flex; }
.footer[data-variant='simple'] .contact { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 0 1.25rem; }
.footer[data-variant='columns'] h2 { margin-block-end: 0.25rem; font-size: 1.05rem; }
.footer[data-variant='columns'] .preferences { grid-column: 1 / -1; }
@media (max-width: 47.99rem) {
  .footer[data-variant='columns'] :deep(.seals), .footer[data-variant='columns'] .about { grid-column: 1 / -1; }
}
</style>
