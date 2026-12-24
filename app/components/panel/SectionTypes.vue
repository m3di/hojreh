<script setup lang="ts">
import type { SectionForm } from '~/forms/fields'

/** Which kind of section to add. */
const open = defineModel<boolean>({ required: true })
defineProps<{ forms: SectionForm[] }>()
const emit = defineEmits<{ choose: [SectionForm] }>()
const { t } = useLanguage()
const text = useFieldText()
</script>

<template>
  <PanelDialog
    v-model="open"
    wide
    :title="t('panel.theme.section.add')"
  >
    <ul class="types">
      <li
        v-for="item in forms"
        :key="item.type"
      >
        <button
          class="card type"
          type="button"
          @click="emit('choose', item)"
        >
          <strong>{{ text.section(item.type) }}</strong>
          <small class="muted">{{ text.sectionText(item.type, item.description) }}</small>
        </button>
      </li>
    </ul>
  </PanelDialog>
</template>

<style scoped>
.types { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
.panel .type { gap: 0.25rem; inline-size: 100%; block-size: 100%; align-content: start; color: inherit; font: inherit; text-align: start; cursor: pointer; }
</style>
