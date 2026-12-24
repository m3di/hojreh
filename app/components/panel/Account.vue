<script setup lang="ts">
import { LANGUAGE_CODES, LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import { loadPanelMessages } from '~/utils/messages'

/** Who is signed in, with the panel's own language and light or dark mode. */
const emit = defineEmits<{ follow: [] }>()
const { t, language } = useLanguage()
const staff = useStaff()
const panelLanguage = usePanelLanguage()
const { version } = useRuntimeConfig().public

async function changeLanguage(event: Event) {
  const next = (event.target as HTMLSelectElement).value as Language
  // Loaded first, so the page never shows a key instead of its text.
  await loadPanelMessages(next)
  panelLanguage.value = next
}

async function signOut() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  reloadNuxtApp({ path: '/panel/login', force: true })
}
</script>

<template>
  <div class="account">
    <NuxtLink
      v-if="staff"
      to="/panel/account"
      class="person"
      @click="emit('follow')"
    >
      <PanelIcon name="account" />
      <span>
        <strong><bdi>{{ staff.name }}</bdi></strong>
        <small>{{ t(`panel.role.${staff.role}`) }} · {{ t('panel.account.title') }}</small>
      </span>
    </NuxtLink>
    <div class="choices">
      <label class="field">
        <small>{{ t('shop.language') }}</small>
        <select
          :value="language"
          @change="changeLanguage"
        >
          <option
            v-for="code in LANGUAGE_CODES"
            :key="code"
            :value="code"
          >{{ LANGUAGES[code].name }}</option>
        </select>
      </label>
      <PanelModeChoice />
    </div>
    <button
      v-if="staff"
      class="button button-quiet"
      type="button"
      @click="signOut"
    >
      {{ t('panel.logout') }}
    </button>
    <small class="muted">{{ t('panel.version', { version }) }}</small>
  </div>
</template>

<style scoped>
.account { display: grid; gap: 0.75rem; }
.person { display: flex; align-items: center; gap: 0.75rem; min-block-size: 44px; padding-inline: 0.75rem; color: inherit; text-decoration: none; }
.person small { display: block; color: var(--color-text-muted); }
.choices { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
</style>
