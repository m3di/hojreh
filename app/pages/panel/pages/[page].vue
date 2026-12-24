<script setup lang="ts">
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { faultProblems, findFaults, merge, toInput } from '~/forms/values'
import type { SectionItem } from '~/components/panel/SectionList.vue'
import type { Translated } from '#shared/translated'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

interface PageForm {
  title: Translated
  slug: Translated
  seoTitle: Translated
  seoDescription: Translated
  sections: SectionItem[]
}

const { t, pick, language, date } = useLanguage()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const { confirm } = useConfirm()
const { done } = useToast()
const text = useFieldText()

const ref_ = String(route.params.page)
const isNew = ref_ === 'new'
const { data: forms, error: formsError, refresh: refreshForms } = await useDraft().forms()
const { data, error, refresh } = await useAsyncData(`panel-page-${ref_}`, () =>
  isNew ? Promise.resolve(null) : operation('pages.get', { page: ref_ }), { deep: false })

type View = Serialized<OperationOutput<'pages.update'>>
/** What is known of the page beside its form: whether it is published, and where. */
const view = shallowRef<View | null>(data.value ?? null)
function read(from: View) {
  view.value = from
  const { title, slug, seoTitle, seoDescription, sections, revision } = from
  return { doc: { title, slug, seoTitle, seoDescription, sections } as PageForm, revision }
}
const target = ref(ref_)
const formOf = (type: string) => forms.value!.sections.find(item => item.type === type)?.settings

const TEXTS = ['title', 'slug', 'seoTitle', 'seoDescription'] as const
const filled = (value: Translated) => Object.fromEntries(Object.entries(value).flatMap(([code, words]) => words?.trim() ? [[code, words.trim()]] : [])) as Translated
const clean = (doc: PageForm): PageForm => ({
  ...doc,
  ...Object.fromEntries(TEXTS.map(name => [name, filled(doc[name])])),
  sections: doc.sections.map((section) => {
    const form = formOf(section.type)
    return form ? { ...section, settings: toInput(form, section.settings) as SectionItem['settings'] } : section
  }),
})

const editor = useEditor<PageForm>({
  start: data.value ? read(data.value) : { doc: { title: {}, slug: {}, seoTitle: {}, seoDescription: {}, sections: [] }, revision: 0 },
  load: async () => read(await operation('pages.get', { page: target.value })),
  merge: (original, mine, theirs) => merge(original, mine, theirs, { sections: (item: SectionItem) => item.id }),
  clean,
  check: (doc): Record<string, Problem> => ({
    ...Object.keys(filled(doc.title)).length ? {} : { title: { key: 'errors.issue.name_needed' as const } },
    ...Object.assign({}, ...clean(doc).sections.map((section, index) => {
      const form = formOf(section.type)
      return form ? faultProblems(findFaults(form, section.settings), `sections.${index}.settings`) : {}
    })) as Record<string, Problem>,
  }),
  explain: (failure): Record<string, Problem> => apiFailure(failure).details?.reason === 'slug_taken' ? { slug: describeFailure(failure) } : {},
  create: !isNew
    ? undefined
    : async (doc) => {
      const created = await operation('pages.create', doc)
      target.value = created.ref
      return read(created)
    },
  async save(patch, expectedRevision) {
    const saved = read(await operation('pages.update', { page: target.value, expectedRevision, ...patch } as OperationInput<'pages.update'>))
    if (!isNew) done('panel.pages.saved')
    return saved
  },
})
const { form, original, dirty, busy, problem, problems, clash, submit, discard } = editor
async function save() {
  await submit()
  if (!isNew || editor.isNew.value || dirty.value) return
  done('panel.pages.created')
  await navigateTo(`/panel/pages/${target.value}`, { replace: true })
}

const title = computed(() => pick(original.value.title) || t(isNew ? 'panel.pages.new' : 'panel.product.untitled'))
useHead({ title: () => title.value })
const texts = computed(() => [form.value.title, ...form.value.sections.flatMap(({ type, settings }) =>
  (formOf(type)?.fields ?? []).filter(field => field.kind === 'translated').map(field => settings[field.key] as Translated))])

const actions = useAction()
const preview = useDraftPreview()
const openPreview = () => actions.act(() => preview(target.value))
const publish = () => actions.act(async () => {
  editor.accept(read(await operation('pages.publish', { page: target.value, expectedRevision: editor.revision.value })))
  done('panel.pages.published')
})
async function unpublish() {
  if (!await confirm({
    title: { key: 'panel.pages.unpublish.title', values: { name: title.value } },
    lines: [{ key: 'panel.pages.unpublish.text' }],
    confirm: 'panel.pages.unpublish',
  })) return
  await actions.act(async () => {
    editor.accept(read(await operation('pages.unpublish', { page: target.value })))
    done('panel.pages.unpublished')
  })
}
async function remove() {
  if (!await confirm({
    title: { key: 'panel.pages.delete.title', values: { name: title.value } },
    lines: [{ key: 'panel.pages.delete.text' }, ...view.value?.status === 'published' ? [{ key: 'panel.pages.delete.hide' as const }] : []],
    confirm: 'panel.delete.forever',
    danger: true,
  })) return
  if (!await actions.act(() => operation('pages.delete', { page: target.value }))) return
  discard()
  done('panel.pages.deleted', { name: title.value })
  await navigateTo('/panel/pages')
}
const live = computed(() => view.value?.status === 'published' ? view.value.paths[language.value] ?? Object.values(view.value.paths)[0] : undefined)

function clashLabel(path: string): string {
  const [list, id, ...rest] = path.split('.')
  return list === 'sections' && id ? [text.pathLabel(id), ...rest.length ? [text.pathLabel(rest.filter(part => part !== 'settings').join('.'))] : []].join(' › ') : text.pathLabel(path)
}
</script>

<template>
  <PanelFailed
    v-if="!forms || (!isNew && !data)"
    :error="formsError ?? error"
    @retry="refreshForms().then(() => refresh())"
  />
  <form
    v-else
    class="stack-wide"
    novalidate
    @submit.prevent="save"
  >
    <PanelHeader
      :title="title"
      :back="{ to: '/panel/pages', label: t('panel.pages.title') }"
    >
      <span
        v-if="!isNew"
        class="badge"
      ><bdi>{{ ref_ }}</bdi></span>
    </PanelHeader>

    <section
      v-if="view && !isNew"
      class="card"
    >
      <div class="row">
        <p
          class="grow"
          role="status"
        >
          <strong>{{ t(view.status === 'draft' ? 'panel.pages.state.draft' : view.unpublishedChanges ? 'panel.pages.state.changed' : 'panel.pages.state.published') }}</strong>
        </p>
        <button
          v-if="can('theme.write')"
          class="button button-quiet"
          type="button"
          :disabled="actions.busy.value || dirty"
          @click="openPreview"
        >
          <PanelIcon name="view" />{{ t('panel.theme.preview') }}
        </button>
        <button
          v-if="can('theme.publish')"
          class="button"
          type="button"
          :disabled="actions.busy.value || dirty || (view.status === 'published' && !view.unpublishedChanges)"
          @click="publish"
        >
          {{ t('panel.pages.publish') }}
        </button>
      </div>
      <p
        v-if="dirty"
        class="muted"
      >
        {{ t('panel.pages.saveFirst') }}
      </p>
      <p
        v-else-if="!can('theme.publish') && (view.status === 'draft' || view.unpublishedChanges)"
        class="muted"
      >
        {{ t('panel.theme.publish.notAllowed') }}
      </p>
      <a
        v-if="live"
        :href="live"
        target="_blank"
        class="live"
      >{{ t('panel.pages.open') }}</a>
      <FormError :message="actions.problem.value" />
    </section>

    <section class="card">
      <PanelContentLanguage :texts="texts" />
      <PanelTranslatedInput
        v-model="form.title"
        :label="t('panel.field.title')"
        :max-length="160"
        :problems="problems"
        path="title"
      />
    </section>

    <section class="stack">
      <h2>{{ t('panel.field.sections') }}</h2>
      <p class="muted">
        {{ t('panel.pages.sections.text') }}
      </p>
      <PanelSectionList
        v-model="form.sections"
        :forms="forms.sections"
        :problems="problems"
        :can-edit="can('theme.write')"
      />
    </section>

    <section class="card">
      <PanelSeoFields
        v-model="form"
        :problems="problems"
      />
      <template v-if="data?.oldSlugs.length">
        <p>{{ t('panel.seo.old') }}</p>
        <ul>
          <li
            v-for="slug in data.oldSlugs"
            :key="slug"
          >
            <bdi>{{ slug }}</bdi>
          </li>
        </ul>
      </template>
    </section>

    <section
      v-if="view && !isNew"
      class="row muted"
    >
      <small class="grow">{{ view.publishedAt ? t('panel.pages.publishedAt', { date: date(view.publishedAt, { time: true }) }) : '' }}</small>
      <template v-if="can('theme.publish')">
        <button
          v-if="view.status === 'published'"
          class="button button-quiet"
          type="button"
          :disabled="actions.busy.value"
          @click="unpublish"
        >
          {{ t('panel.pages.unpublish') }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          :disabled="actions.busy.value"
          @click="remove"
        >
          <PanelIcon name="trash" />{{ t('panel.pages.delete') }}
        </button>
      </template>
    </section>

    <PanelSaveBar
      v-if="can('theme.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      :clash-label="clashLabel"
      :label="isNew ? t('panel.pages.create') : undefined"
      @discard="discard"
    />
  </form>
</template>

<style scoped>
.live { display: inline-flex; align-items: center; justify-self: start; min-block-size: 44px; }
</style>
