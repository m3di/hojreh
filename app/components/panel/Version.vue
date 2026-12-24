<script setup lang="ts">
/** Says that a newer version exists. Shows nothing when there is none, or when the question fails. */
const { t } = useLanguage()
const operation = useOperation()
const { data } = await useAsyncData('panel-version', () => operation('system.get-version', {}).catch(() => null), { deep: false })
</script>

<template>
  <section
    v-if="data?.newer"
    class="card stack"
  >
    <h2>{{ t('panel.update.title', { version: data.newer.version }) }}</h2>
    <p>{{ t('panel.update.text', { version: data.version }) }}</p>
    <a
      :href="data.newer.notes"
      target="_blank"
      rel="noopener noreferrer"
    >{{ t('panel.update.notes') }}</a>
  </section>
</template>
