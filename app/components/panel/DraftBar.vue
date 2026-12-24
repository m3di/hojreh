<script setup lang="ts">
/** On every page about the look: how much is waiting in the draft, a look at it, and making it live. */
const { t } = useLanguage()
const operation = useOperation()
const can = useCan()
const { data, refresh } = useDraftChanges()
const preview = useDraftPreview()
const { confirm } = useConfirm()
const { done } = useToast()
const { busy, problem, act } = useAction()
const link = ref<string | null>(null)

const open = () => act(async () => void (link.value = await preview()))

async function publish() {
  const count = data.value?.count ?? 0
  const yes = await confirm({
    title: { key: 'panel.theme.publish.title' },
    lines: [{ key: 'panel.theme.publish.text', values: { count } }],
    confirm: 'panel.theme.publish.confirm',
  })
  if (!yes) return
  await act(async () => {
    try {
      // The revision that was counted, so that nothing goes live that nobody has seen.
      const { version } = await operation('theme.publish', { expectedRevision: data.value!.revision })
      done('panel.theme.published', { version })
    }
    finally {
      await refresh()
      await refreshNuxtData('panel-theme-versions')
    }
  })
}
</script>

<template>
  <section class="card">
    <div class="row">
      <strong
        class="grow"
        role="status"
      >{{ data?.count ? t('panel.theme.unpublished', { count: data.count }) : t('panel.theme.upToDate') }}</strong>
      <button
        v-if="can('theme.write')"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="open"
      >
        <PanelIcon name="view" />{{ t('panel.theme.preview') }}
      </button>
      <button
        v-if="can('theme.publish')"
        class="button"
        type="button"
        :disabled="busy || !data?.count"
        @click="publish"
      >
        {{ t('panel.theme.publish') }}
      </button>
    </div>
    <p
      v-if="data?.count && !can('theme.publish')"
      class="muted"
    >
      {{ t('panel.theme.publish.notAllowed') }}
    </p>
    <FormError :message="problem" />
    <div v-if="link">
      <p>{{ t('panel.theme.preview.link') }}</p>
      <PanelCopyText
        :text="link"
        :label="t('panel.theme.preview')"
      />
    </div>
  </section>
</template>
