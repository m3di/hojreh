<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Theme } from '#shared/theme/schema'
import type { MessageKey } from '~/utils/messages'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const operation = useOperation()
const can = useCan()
const problem = ref<MessageKey | null>(null)
const busy = ref(false)

useHead({ title: () => t('panel.title') })

const { data, error, refresh } = await useAsyncData('panel-home', async () => {
  const [settings, draft, versions, audit] = await Promise.all([
    operation('settings.get', {}),
    operation('theme.get-draft', {}),
    operation('theme.list-versions', { limit: 5 }),
    can('audit.read') ? operation('audit.list', { limit: 10 }) : [],
  ])
  return { settings, draft, versions, audit }
})

const name = ref({ ...data.value?.settings.doc.name })
const style = reactive({ brand: '', mode: 'system' as Theme['style']['mode'] })
const header = reactive<Pick<Theme['variants']['header'], 'height' | 'menuButton'>>({ height: 'regular', menuButton: 'before-brand' })

watchEffect(() => {
  const theme = data.value?.draft.theme
  if (!theme) return
  Object.assign(style, { brand: theme.style.palette.brand, mode: theme.style.mode })
  Object.assign(header, { height: theme.variants.header.height, menuButton: theme.variants.header.menuButton })
})

async function act(work: () => Promise<unknown>) {
  busy.value = true
  problem.value = null
  try {
    await work()
    await refresh()
  }
  catch (error) {
    problem.value = failureMessage(error)
  }
  finally {
    busy.value = false
  }
}

const saveSettings = () => act(() => operation('settings.update', {
  patch: { name: name.value }, expectedRevision: data.value?.settings.revision,
}))
const saveDraft = () => act(() => operation('theme.update-draft', {
  patch: { style: { palette: { brand: style.brand }, mode: style.mode }, variants: { header } },
  expectedRevision: data.value?.draft.revision,
}))
const publish = () => act(() => operation('theme.publish', { expectedRevision: data.value?.draft.revision }))
const restore = (version: number) => act(() => operation('theme.restore', { version }))
</script>

<template>
  <div v-if="error || !data">
    <FormError :message="failureMessage(error)" />
    <button
      class="button"
      type="button"
      @click="refresh()"
    >
      {{ t('panel.retry') }}
    </button>
  </div>
  <div v-else>
    <FormError :message="problem" />

    <form @submit.prevent="saveSettings">
      <h2>{{ t('panel.settings.title') }}</h2>
      <label
        v-for="code in data.settings.doc.languages.enabled"
        :key="code"
        class="field"
      >
        <span>{{ t('panel.settings.name', { language: LANGUAGES[code].name }) }}</span>
        <input
          v-model="name[code]"
          :dir="LANGUAGES[code].dir"
          :lang="code"
          maxlength="80"
        >
      </label>
      <button
        v-if="can('settings.write')"
        class="button"
        :disabled="busy"
      >
        {{ t('panel.save') }}
      </button>
    </form>

    <form @submit.prevent="saveDraft">
      <h2>{{ t('panel.theme.title') }} · {{ t('panel.theme.draft', { revision: data.draft.revision }) }}</h2>
      <label class="field">
        <span>{{ t('panel.theme.brand') }}</span>
        <input
          v-model="style.brand"
          type="color"
        >
      </label>
      <label class="field">
        <span>{{ t('panel.theme.mode') }}</span>
        <select v-model="style.mode">
          <option value="system">{{ t('shop.mode.system') }}</option>
          <option value="light">{{ t('shop.mode.light') }}</option>
          <option value="dark">{{ t('shop.mode.dark') }}</option>
        </select>
      </label>
      <label class="field">
        <span>{{ t('panel.theme.height') }}</span>
        <select v-model="header.height">
          <option
            v-for="height in (['compact', 'regular', 'tall'] as const)"
            :key="height"
            :value="height"
          >{{ t(`panel.theme.height.${height}`) }}</option>
        </select>
      </label>
      <label class="field">
        <span>{{ t('panel.theme.menuButton') }}</span>
        <select v-model="header.menuButton">
          <option
            v-for="place in (['before-brand', 'after-brand', 'end'] as const)"
            :key="place"
            :value="place"
          >{{ t(`panel.theme.menuButton.${place}`) }}</option>
        </select>
      </label>
      <ul v-if="data.draft.colorAdjustments.length">
        <li
          v-for="change in data.draft.colorAdjustments"
          :key="`${change.mode} ${change.role}`"
        >
          {{ t(`panel.theme.adjusted.${change.mode}`) }}:
          {{ t('panel.theme.adjusted', { role: change.role, requested: change.requested, used: change.used }) }}
        </li>
      </ul>
      <button
        class="button"
        :disabled="busy"
      >
        {{ t('panel.save') }}
      </button>
      <button
        v-if="can('theme.publish')"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="publish"
      >
        {{ t('panel.theme.publish') }}
      </button>
    </form>

    <section>
      <h2>{{ t('panel.theme.versions') }}</h2>
      <p v-if="!data.versions.length">
        {{ t('panel.theme.versions.none') }}
      </p>
      <ul>
        <li
          v-for="(item, index) in data.versions"
          :key="item.version"
        >
          {{ t('panel.theme.version', { version: item.version }) }} · {{ date(item.publishedAt, { time: true }) }}
          <strong v-if="index === 0">{{ t('panel.theme.live') }}</strong>
          <button
            class="button button-quiet"
            type="button"
            :disabled="busy"
            @click="restore(item.version)"
          >
            {{ t('panel.theme.restore') }}
          </button>
        </li>
      </ul>
    </section>

    <section v-if="data.audit.length">
      <h2>{{ t('panel.audit.title') }}</h2>
      <ul>
        <li
          v-for="row in data.audit"
          :key="row.id"
        >
          <bdi>{{ row.operation }}</bdi> · <bdi>{{ row.target }}</bdi> · <bdi>{{ row.actorLabel }}</bdi> · {{ date(row.at, { time: true }) }}
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
form, section { margin-block-end: calc(var(--space) * 2); }
</style>
