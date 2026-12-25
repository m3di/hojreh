<script setup lang="ts">
import { homePath, searchPath } from '#shared/paths'

definePageMeta({ viewTransition: true })
const shop = useShop()
const { t, pick, language } = useLanguage()
const { load } = useStorefront()
const { data, error } = await useAsyncData(`home:${language.value}`, () => load<HomePageData>('pages/home'))
if (error.value) showFailure(error.value)

const sections = computed(() => data.value?.sections ?? [])
const name = computed(() => pick(shop.value.settings.name))
const hero = computed(() => sections.value.find(section => section.type === 'hero' && section.data))
/** A hero at the top holds the page's main heading. */
const titled = computed(() => sections.value[0]?.type === 'hero' && !!sections.value[0].data)

const absolute = useAbsolute()
usePageHead(() => ({
  title: name.value,
  description: (hero.value?.type === 'hero' && pick(hero.value.settings.text)) || pick(shop.value.settings.description) || pick(shop.value.variants.footerText),
  paths: Object.fromEntries(shop.value.settings.languages.enabled.map(code => [code, homePath(code)])),
  data: [
    organizationData(shop.value.settings, pick, absolute(homePath(language.value))),
    {
      '@type': 'WebSite',
      'name': name.value,
      'url': absolute(homePath(language.value)),
      'inLanguage': language.value,
      'potentialAction': {
        '@type': 'SearchAction', 'target': `${absolute(searchPath(language.value))}?q={search_term_string}`, 'query-input': 'required name=search_term_string',
      },
    },
  ],
}))
</script>

<template>
  <div>
    <h1
      v-if="!titled"
      :class="sections.length ? 'visually-hidden' : 'wrap title'"
    >
      {{ name }}
    </h1>
    <PageSections
      v-if="sections.length"
      :sections="sections"
      page="home"
    />
    <p
      v-else
      class="wrap"
    >
      {{ t('shop.home.empty') }}
    </p>
  </div>
</template>

<style scoped>
.title { margin-block-start: calc(var(--space) * 2); }
</style>
