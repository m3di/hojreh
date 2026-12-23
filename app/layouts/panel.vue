<script setup lang="ts">
import { LANGUAGE_CODES, LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import { panelLinks } from '~/navigation'
import { loadPanelMessages } from '~/utils/messages'

const staff = useStaff()
const { t, language } = useLanguage()
const can = useCan()
const links = computed(() => panelLinks.filter(link => can(link.permission)))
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
  <div>
    <header class="bar">
      <strong>{{ t('panel.title') }}</strong>
      <span v-if="staff">{{ t('panel.signedIn', { name: staff.name, role: t(`panel.role.${staff.role}`) }) }}</span>
      <a href="/">{{ t('panel.viewShop') }}</a>
      <label class="field">
        <span>{{ t('shop.language') }}</span>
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
      <DisplayModeSelect />
      <button
        v-if="staff"
        class="button button-quiet"
        type="button"
        @click="signOut"
      >
        {{ t('panel.logout') }}
      </button>
    </header>
    <nav
      v-if="links.length"
      class="page links"
      :aria-label="t('panel.nav')"
    >
      <NuxtLink
        v-for="link in links"
        :key="link.to"
        :to="link.to"
      >{{ t(link.label) }}</NuxtLink>
    </nav>
    <main class="page">
      <slot />
    </main>
    <footer class="page">
      <small>{{ t('panel.version', { version }) }}</small>
    </footer>
  </div>
</template>

<style scoped>
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space);
  padding: var(--space);
  border-block-end: 1px solid var(--color-border);
}
.bar .field { margin: 0; }
.links { display: flex; flex-wrap: wrap; gap: var(--space); }
.page { max-inline-size: 60rem; margin-inline: auto; padding: var(--space); }
</style>
