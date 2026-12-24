<script setup lang="ts">
/** After somebody else saved the same thing: says that nothing typed was lost, and what to look at before saving again. */
defineProps<{ clash: string[] | null }>()
const { t } = useLanguage()
const { pathLabel } = useFieldText()
</script>

<template>
  <div
    v-if="clash"
    class="note note-warning stack"
    role="alert"
  >
    <strong>{{ t('panel.clash.title') }}</strong>
    <p>{{ t(clash.length ? 'panel.clash.both' : 'panel.clash.text') }}</p>
    <ul v-if="clash.length">
      <li
        v-for="path in clash"
        :key="path"
      >
        {{ pathLabel(path) }}
      </li>
    </ul>
  </div>
</template>
