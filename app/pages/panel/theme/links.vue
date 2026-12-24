<script setup lang="ts">
import { onlyFields } from '~/forms/fields'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
useHead({ title: () => t('panel.theme.links') })
const { data: forms, error, refresh } = await useDraft().forms()
const { data: draft, error: draftError, refresh: refreshDraft } = await useAsyncData('panel-theme-draft-links', () => operation('theme.get-draft', {}), { deep: false })
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.theme.links')"
      :text="t('panel.theme.links.intro')"
    />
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
      :form="onlyFields(forms.variants, key => /Links$/.test(key))"
    />
  </div>
</template>
