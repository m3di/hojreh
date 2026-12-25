<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick } = useLanguage()
const operation = useOperation()
const can = useCan()
useHead({ title: () => t('panel.pages.title') })
const { data, error, refresh } = await useAsyncData('panel-pages', () => operation('pages.list', {}).then(({ pages }) => pages), { deep: false })
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.pages.title')"
      :text="t('panel.pages.intro')"
    >
      <NuxtLink
        v-if="can('theme.write')"
        to="/panel/pages/new"
        class="button"
      >
        <PanelIcon name="plus" />{{ t('panel.pages.new') }}
      </NuxtLink>
    </PanelHeader>
    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <p
      v-else-if="!data.length"
      class="card"
    >
      {{ t('panel.pages.none') }}
    </p>
    <ul
      v-else
      class="list card"
    >
      <li
        v-for="page in data"
        :key="page.ref"
      >
        <NuxtLink
          :to="`/panel/pages/${page.ref}`"
          class="item"
        >
          <span class="item-text">
            <strong><bdi>{{ pick(page.title) }}</bdi></strong>
            <small><bdi>{{ page.ref }}</bdi></small>
          </span>
          <span
            v-if="page.unpublishedChanges"
            class="badge badge-brand"
          >{{ t('panel.pages.changed') }}</span>
          <span
            class="badge"
            :class="{ 'badge-good': page.status === 'published' }"
          >{{ t(`panel.pages.status.${page.status}`) }}</span>
          <PanelIcon name="next" />
        </NuxtLink>
      </li>
    </ul>
    <p
      v-if="can('theme.write')"
      class="muted"
    >
      {{ t('panel.pages.linkThem') }}
      <NuxtLink to="/panel/theme/links">{{ t('panel.theme.links') }}</NuxtLink>
    </p>
  </div>
</template>
