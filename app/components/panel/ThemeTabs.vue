<script setup lang="ts">
const { t } = useLanguage()
</script>

<template>
  <div class="stack">
    <PanelTabs
      :label="t('panel.theme.title')"
      :links="[
        { to: '/panel/theme', label: t('panel.theme.overview') },
        { to: '/panel/theme/style', label: t('panel.theme.style') },
        { to: '/panel/theme/layout', label: t('panel.theme.layout') },
        { to: '/panel/theme/home', label: t('panel.theme.home') },
        { to: '/panel/theme/links', label: t('panel.theme.links') },
        { to: '/panel/theme/versions', label: t('panel.theme.versions') },
      ]"
    />
    <PanelDraftBar />
  </div>
</template>
