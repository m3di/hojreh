<script setup lang="ts">
import { isLinkField, onlyFields } from '~/forms/fields'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
useHead({ title: () => t('panel.theme.layout') })
const { data: forms, error, refresh } = await useDraft().forms()
// A key of its own: pages overlap while one opens, and a shared key would show what the last page loaded.
const { data: draft, error: draftError, refresh: refreshDraft } = await useAsyncData('panel-theme-draft-layout', () => operation('theme.get-draft', {}), { deep: false })
</script>

<template>
  <div class="stack-wide">
    <PanelHeader :title="t('panel.theme.layout')" />
    <PanelThemeTabs />
    <PanelFailed
      v-if="!forms || !draft"
      :error="error ?? draftError"
      @retry="refresh().then(() => refreshDraft())"
    />
    <PanelThemePart
      v-else
      part="variants"
      :start="draft"
      :form="onlyFields(forms.variants, key => !isLinkField(key))"
    />
  </div>
</template>
