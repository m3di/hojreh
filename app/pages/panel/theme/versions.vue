<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const operation = useOperation()
const can = useCan()
const { done } = useToast()
const { changed, putBack } = useDraft()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.theme.versions') })

const { data: versions, error, refresh } = await useAsyncData('panel-theme-versions', () => operation('theme.list-versions', { limit: 50 }), { deep: false })

/** After restoring: photos that the version names and that were deleted since, with the sections that show them. */
const missing = ref<{ media: string, sections: string[] }[]>([])

const restore = (version: number) => act(async () => {
  missing.value = []
  const before = await operation('theme.get-draft', {})
  const after = await operation('theme.restore', { version, expectedRevision: before.revision })
  await changed()
  const { sections } = after.theme.composition.home
  missing.value = after.missingMedia.map(media => ({
    media, sections: sections.filter(section => JSON.stringify(section.settings).includes(`"${media}"`)).map(section => section.id),
  }))
  done('panel.theme.restored', { version }, async () => {
    await putBack(before.theme, after)
    missing.value = []
  })
})
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.theme.versions')"
      :text="t('panel.theme.versions.text')"
    />
    <PanelThemeTabs />
    <FormError :message="problem" />
    <div
      v-if="missing.length"
      class="note note-warning stack"
      role="alert"
    >
      <strong>{{ t('panel.theme.missing.title') }}</strong>
      <p>{{ t('panel.theme.missing.text') }}</p>
      <ul>
        <li
          v-for="item in missing"
          :key="item.media"
        >
          <bdi>{{ item.media }}</bdi>
          <template
            v-for="section in item.sections"
            :key="section"
          >
            · <NuxtLink :to="`/panel/theme/home/${section}`">{{ t('panel.theme.missing.open', { section }) }}</NuxtLink>
          </template>
        </li>
      </ul>
    </div>
    <PanelFailed
      v-if="error || !versions"
      :error="error"
      @retry="refresh()"
    />
    <section
      v-else
      class="card"
    >
      <p v-if="!versions.length">
        {{ t('panel.theme.versions.none') }}
      </p>
      <ul class="list">
        <li
          v-for="(item, index) in versions"
          :key="item.version"
          class="item"
        >
          <span class="item-text">
            <strong>{{ t('panel.theme.version', { version: item.version }) }}</strong>
            {{ ' ' }}<span
              v-if="index === 0"
              class="badge badge-good"
            >{{ t('panel.theme.live') }}</span>
            <small>{{ date(item.publishedAt, { time: true }) }}<template v-if="item.note"> · <bdi>{{ item.note }}</bdi></template></small>
          </span>
          <button
            v-if="can('theme.write')"
            class="button button-quiet"
            type="button"
            :disabled="busy"
            :aria-label="t('panel.theme.restore.name', { version: item.version })"
            @click="restore(item.version)"
          >
            {{ t('panel.theme.restore') }}
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
