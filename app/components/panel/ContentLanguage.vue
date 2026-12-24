<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { Translated } from '#shared/translated'

/** Chooses which language the text fields of a form show. A dot marks a language in which something is still missing. */
const props = defineProps<{ texts?: (Translated | undefined)[] }>()
const { t } = useLanguage()
const { languages, current } = useContentLanguage()
const isMissing = (code: Language) => props.texts?.some(text => text && Object.values(text).some(Boolean) && !text[code]) ?? false
</script>

<template>
  <div
    v-if="languages.length > 1"
    class="switch"
    role="group"
    :aria-label="t('panel.texts.language')"
  >
    <button
      v-for="code in languages"
      :key="code"
      type="button"
      :aria-pressed="current === code"
      :lang="code"
      @click="current = code"
    >
      {{ LANGUAGES[code].name }}
      <span
        v-if="isMissing(code)"
        class="dot"
      ><span class="visually-hidden">{{ t('panel.texts.missing') }}</span></span>
    </button>
  </div>
</template>

<style scoped>
.switch { display: inline-flex; justify-self: start; padding: 3px; border-radius: 12px; background: var(--color-surface-sunken); }
button { display: inline-flex; align-items: center; gap: 0.375rem; min-block-size: 44px; padding-inline: 1rem; border: 0; border-radius: 10px; background: none; color: var(--color-text-muted); font: inherit; cursor: pointer; }
button[aria-pressed='true'] { background: var(--color-surface-raised); color: var(--color-text); font-weight: 600; box-shadow: var(--shadow-raised); }
.dot { inline-size: 0.5rem; block-size: 0.5rem; border-radius: 50%; background: var(--color-danger); }
</style>
