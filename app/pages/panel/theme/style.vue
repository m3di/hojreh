<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
useHead({ title: () => t('panel.theme.style') })
const { data: forms, error, refresh } = await useDraft().forms()
// A key of its own: pages overlap while one opens, and a shared key would show what the last page loaded.
const { data: draft, error: draftError, refresh: refreshDraft } = await useAsyncData('panel-theme-draft-style', () => operation('theme.get-draft', {}), { deep: false })
</script>

<template>
  <div class="stack-wide">
    <PanelHeader :title="t('panel.theme.style')" />
    <PanelThemeTabs />
    <PanelFailed
      v-if="!forms || !draft"
      :error="error ?? draftError"
      @retry="refresh().then(() => refreshDraft())"
    />
    <PanelThemePart
      v-else
      part="style"
      :start="draft"
      :form="forms.style"
    />
  </div>
</template>
