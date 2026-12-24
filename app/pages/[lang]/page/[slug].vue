<script setup lang="ts">
import { contentPath, homePath } from '#shared/paths'
import type { Language } from '#shared/languages'

definePageMeta({ viewTransition: true })
const route = useRoute()
const { t, language } = useLanguage()
const { load } = useStorefront()
const slug = String(route.params.slug)
const { data, error } = await useAsyncData(`page:${language.value}:${slug}`, () => load<ContentPageData>(`content/${encodeURIComponent(slug)}`))
if (error.value || !data.value) showFailure(error.value)

const moved = data.value?.type === 'redirect' ? data.value : null
if (moved) await navigateTo({ path: contentPath(language.value, moved.slug), query: route.query }, { redirectCode: moved.permanent ? 301 : 302, replace: true })

const page = computed(() => data.value?.type === 'page' ? data.value.page : null)
const absolute = useAbsolute()
usePageHead(() => {
  if (!page.value) return { title: '' }
  const { seo, slugs, title } = page.value
  const paths = Object.fromEntries(Object.entries(slugs).map(([code, own]) => [code, contentPath(code as Language, own)]))
  return {
    title: seo.title,
    description: seo.description,
    paths,
    data: [breadcrumbData([
      { name: t('shop.home'), url: absolute(homePath(language.value)) },
      { name: title, url: absolute(paths[language.value]!) },
    ])],
  }
})
</script>

<template>
  <div v-if="page">
    <PageHead :title="page.title">
      <template #before>
        <BreadCrumbs :items="[{ name: t('shop.home'), path: homePath(language) }, { name: page.title }]" />
      </template>
    </PageHead>
    <PageSections
      :sections="page.sections"
      :page="page.ref"
    />
  </div>
</template>
