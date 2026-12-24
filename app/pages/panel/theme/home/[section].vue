<script setup lang="ts">
import { faultProblems, findFaults, startValue, toInput } from '~/forms/values'
import type { SectionForm } from '~/forms/fields'
import type { Translated } from '#shared/translated'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

type Settings = Record<string, unknown>

const { t } = useLanguage()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const text = useFieldText()
const { done } = useToast()
const { changed, forms: loadForms } = useDraft()

const id = String(route.params.section)
const isNew = id === 'new'
const { data: forms, error: formsError, refresh: refreshForms } = await loadForms()
// A key of its own: pages overlap while one opens, and a shared key would show what the last page loaded.
const { data: draft, error, refresh } = await useAsyncData(`panel-theme-draft-${id}`, () => operation('theme.get-draft', {}), { deep: false })

type Draft = NonNullable<typeof draft.value>
const sectionIn = ({ theme }: Pick<Draft, 'theme'>) => theme.composition.home.sections.find(item => item.id === id)
const type = isNew ? String(route.query.type) : draft.value && sectionIn(draft.value)?.type
const form = computed<SectionForm | undefined>(() => forms.value?.sections.find(item => item.type === type))
const title = computed(() => form.value ? text.section(form.value.type) : t('panel.theme.section.gone'))
useHead({ title: () => title.value })

const settingsOf = (from: Draft): Settings => (sectionIn(from)?.settings ?? {}) as Settings
const start = isNew
  ? form.value ? startValue(form.value.settings) as Settings : {}
  : draft.value ? settingsOf(draft.value) : {}

/** The server names a field by its place in the whole theme, the form by its place in the section. */
const inSection = (problems: Record<string, Problem>) => Object.fromEntries(Object.entries(problems)
  .map(([path, problem]) => [path.replace(/^composition\.home\.sections\.\d+\.settings/, 'settings'), problem]))

const editor = useEditor<Settings>({
  start: { doc: start, revision: draft.value?.revision ?? 0 },
  always: isNew,
  async load() {
    const latest = await operation('theme.get-draft', {})
    return { doc: settingsOf(latest), revision: latest.revision }
  },
  clean: doc => toInput(form.value!.settings, doc) as Settings,
  check: doc => faultProblems(findFaults(form.value!.settings, toInput(form.value!.settings, doc)), 'settings'),
  explain: error => inSection(fieldProblems(error)),
  async save(patch, revision, doc) {
    const saved = isNew
      ? await operation('theme.add-section', { page: 'home', type: form.value!.type as 'rich-text', settings: doc })
      : await operation('theme.update-section', { reference: `home/${id}`, settings: patch })
    await changed()
    done(isNew ? 'panel.theme.section.added' : 'panel.theme.section.saved', { name: title.value })
    return { doc: 'section' in saved ? saved.section?.settings as Settings ?? doc : doc, revision: saved.revision ?? revision }
  },
})
const { form: settings, dirty, busy, problem, problems, submit, discard } = editor
const save = async () => {
  if (await submit() && isNew) await navigateTo('/panel/theme/home')
}
const texts = computed(() => (form.value?.settings.fields ?? []).filter(field => field.kind === 'translated').map(field => settings.value[field.key] as Translated))
const hasTexts = computed(() => JSON.stringify(form.value ?? '').includes('"kind":"translated"'))
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="title"
      :text="form ? text.sectionText(form.type, form.description) : undefined"
      :back="{ to: '/panel/theme/home', label: t('panel.theme.home') }"
    />
    <PanelFailed
      v-if="!forms || !draft"
      :error="formsError ?? error"
      @retry="refreshForms().then(() => refresh())"
    />
    <p
      v-else-if="!form"
      class="card"
    >
      {{ t('panel.theme.section.gone.text') }}
    </p>
    <form
      v-else
      class="stack-wide"
      novalidate
      @submit.prevent="save"
    >
      <PanelContentLanguage
        v-if="hasTexts"
        :texts="texts"
      />
      <FormError :message="problems.settings ?? null" />
      <section class="card">
        <PanelSchemaForm
          v-model="settings"
          :form="form.settings"
          :scope="`section.${form.type}`"
          :problems="problems"
          path="settings"
        />
      </section>
      <PanelSaveBar
        v-if="can('theme.write')"
        :dirty="dirty || isNew"
        :busy="busy"
        :problem="problem"
        :label="isNew ? t('panel.theme.section.add') : undefined"
        @discard="discard"
      />
    </form>
  </div>
</template>
