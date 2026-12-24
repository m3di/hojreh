<script setup lang="ts">
import type { Translated } from '#shared/translated'
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

interface CategoryForm {
  name: Translated
  description: Translated
  slug: Translated
  seoTitle: Translated
  seoDescription: Translated
  image: string | null
  visible: boolean
  /** Only for a new one. Later it is moved in the list. */
  parent: string | null
}

const { t, pick } = useLanguage()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const { confirm } = useConfirm()
const { done } = useToast()
const { flat, refresh: refreshTree } = useCategories()

const ref_ = String(route.params.category)
const isNew = ref_ === 'new'
const { data, error, refresh } = await useAsyncData(`panel-category-${ref_}`, () =>
  isNew ? Promise.resolve(null) : operation('catalog.get-category', { category: ref_ }), { deep: false })

type View = Serialized<OperationOutput<'catalog.update-category'>>
const read = ({ name, description, slug, seoTitle, seoDescription, image, visible, revision }: View) =>
  ({ doc: { name, description, slug, seoTitle, seoDescription, image, visible, parent: null } as CategoryForm, revision })
const empty = (): CategoryForm => ({ name: {}, description: {}, slug: {}, seoTitle: {}, seoDescription: {}, image: null, visible: true, parent: null })

const TEXTS = ['name', 'description', 'slug', 'seoTitle', 'seoDescription'] as const
const filled = (text: Translated) => Object.fromEntries(Object.entries(text).flatMap(([code, value]) => value?.trim() ? [[code, value.trim()]] : [])) as Translated

const target = ref(ref_)
const { isNew: isUnsaved, form, original, dirty, busy, problem, problems, clash, submit, discard } = useEditor<CategoryForm>({
  start: data.value ? read(data.value) : { doc: empty(), revision: 0 },
  load: async () => read(await operation('catalog.get-category', { category: target.value })),
  clean: doc => ({ ...doc, ...Object.fromEntries(TEXTS.map(name => [name, filled(doc[name])])) }),
  check: ({ name }): Record<string, Problem> => Object.keys(filled(name)).length ? {} : { name: { key: 'errors.issue.name_needed' } },
  explain(failure): Record<string, Problem> {
    const { details } = apiFailure(failure)
    return details?.reason === 'slug_taken' ? { slug: describeFailure(failure) } : {}
  },
  create: !isNew
    ? undefined
    : async (doc) => {
      const view = await operation('catalog.create-category', doc)
      target.value = view.ref
      return read(view)
    },
  async save(patch, revision) {
    const view = await operation('catalog.update-category', { category: target.value, expectedRevision: revision, ...patch } as OperationInput<'catalog.update-category'>)
    if (!isNew) done('panel.category.saved')
    await refreshTree()
    return read(view)
  },
})
const title = computed(() => pick(original.value.name) || t(isNew ? 'panel.categories.new' : 'panel.product.untitled'))
useHead({ title: () => title.value })

async function save() {
  await submit()
  if (!isNew || isUnsaved.value || dirty.value) return
  done('panel.category.created', { name: pick(form.value.name) })
  await navigateTo('/panel/categories')
}

const own = computed(() => flat.value.find(item => item.ref === ref_))
const removing = useAction()
async function remove() {
  const yes = await confirm({
    title: { key: 'panel.category.delete.title', values: { name: title.value } },
    lines: [
      { key: 'panel.category.delete.text', values: { count: own.value?.products ?? 0 } },
      ...original.value.visible ? [{ key: 'panel.category.delete.hide' as const }] : [],
    ],
    confirm: 'panel.delete.forever',
    danger: true,
  })
  if (!yes) return
  if (!await removing.act(() => operation('catalog.delete-category', { category: ref_ }))) return
  discard()
  done('panel.category.deleted', { name: title.value })
  await navigateTo('/panel/categories')
}
</script>

<template>
  <PanelFailed
    v-if="error || (!isNew && !data)"
    :error="error"
    @retry="refresh()"
  />
  <form
    v-else
    class="stack-wide"
    novalidate
    @submit.prevent="save"
  >
    <PanelHeader
      :title="title"
      :back="{ to: '/panel/categories', label: t('panel.categories.title') }"
    >
      <span
        v-if="!isNew"
        class="badge"
      ><bdi>{{ ref_ }}</bdi></span>
    </PanelHeader>

    <section class="card">
      <PanelContentLanguage :texts="[form.name, form.description]" />
      <PanelTranslatedInput
        v-model="form.name"
        :label="t('panel.field.name')"
        :max-length="160"
        :problems="problems"
        path="name"
      />
      <PanelField
        v-if="isNew"
        v-slot="{ field }"
        :label="t('panel.field.parent')"
        :hint="t('panel.categories.levels', { count: 3 })"
        :problem="problems.parent"
      >
        <PanelCategoryInput
          v-model="form.parent"
          :field="field"
          :max-depth="2"
          :empty-label="t('panel.categories.top')"
        />
      </PanelField>
      <PanelToggle
        v-model="form.visible"
        :label="t('panel.field.visible')"
        :hint="t('panel.category.visible.hint')"
      />
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.field.image')"
        :hint="t('panel.category.image.hint')"
        :problem="problems.image"
      >
        <PanelMediaInput
          v-model="form.image"
          :field="field"
          kind="image"
        />
      </PanelField>
      <PanelTranslatedInput
        v-model="form.description"
        optional
        multiline
        :label="t('panel.field.description')"
        :hint="t('panel.category.description.hint')"
        :max-length="20000"
        :problems="problems"
        path="description"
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

    <section v-if="data && can('catalog.write')">
      <button
        class="button button-quiet"
        type="button"
        :disabled="removing.busy.value"
        @click="remove"
      >
        <PanelIcon name="trash" />{{ t('panel.category.delete') }}
      </button>
      <FormError :message="removing.problem.value" />
    </section>

    <PanelSaveBar
      v-if="can('catalog.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      :label="isNew ? t('panel.category.create') : undefined"
      @discard="discard"
    />
  </form>
</template>
