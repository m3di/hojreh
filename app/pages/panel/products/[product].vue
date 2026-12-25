<script setup lang="ts">
import {
  checkProduct, emptyProduct, explainProductFailure, mergeProduct, removedVariants, toCreateInput, toProductForm, toSaveInput,
} from '~/forms/product'
import type { ProductForm } from '~/forms/product'
import { moveItem } from '~/forms/values'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, date } = useLanguage()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const { confirm } = useConfirm()
const { done, failed } = useToast()
const { pathLabel } = useFieldText()
const { flat } = useCategories()
const { remember } = useMediaItems()

const ref_ = String(route.params.product)
const isNew = ref_ === 'new'
const { data, error, refresh } = await useAsyncData(`panel-product-${ref_}`, () =>
  isNew ? Promise.resolve(null) : operation('catalog.get-product', { product: ref_ }), { deep: false })

type View = NonNullable<typeof data.value>
const stock = ref<Record<string, number>>({})
/** Of the stock, what is kept for unfinished orders. Only reading the product tells, not saving it. */
const held = ref<Record<string, number>>({})
function read(view: View) {
  remember(view.media)
  held.value = Object.fromEntries(view.variants.map(variant => [variant.ref, variant.held]))
  stock.value = Object.fromEntries(view.variants.map(variant => [variant.ref, variant.stock]))
  return { doc: toProductForm({ ...view, media: view.media.map(item => item.ref) }), revision: view.revision }
}

/** The product, once it has a reference. */
const target = ref(ref_)
const editor = useEditor<ProductForm>({
  start: data.value ? read(data.value) : { doc: emptyProduct(), revision: 0 },
  load: async () => read(await operation('catalog.get-product', { product: target.value })),
  check: checkProduct,
  explain: (error, form) => explainProductFailure(apiFailure(error).details, fieldProblems(error), form),
  merge: mergeProduct,
  create: !isNew
    ? undefined
    : async (doc) => {
      const view = await operation('catalog.create-product', toCreateInput(doc))
      target.value = view.ref
      return keep(view)
    },
  async save(_patch, revision, doc, before) {
    const lost = removedVariants(before.variants, doc.variants).length
    const saved = keep(await operation('catalog.save-product', toSaveInput(target.value, revision, before, doc)))
    if (!isNew) done(lost ? 'panel.product.saved.removed' : 'panel.product.saved', { count: lost })
    return saved
  },
})
function keep(view: Parameters<typeof toProductForm>[0] & { revision: number, variants: { ref: string, stock: number }[] }) {
  stock.value = Object.fromEntries(view.variants.map(variant => [variant.ref, variant.stock]))
  return { doc: toProductForm(view), revision: view.revision }
}
const { form, original, dirty, busy, problem, problems, clash, submit, discard } = editor

async function save() {
  await submit()
  if (!isNew || editor.isNew.value || dirty.value) return
  done(form.value.status === 'active' ? 'panel.product.created' : 'panel.product.created.draft')
  await navigateTo(`/panel/products/${target.value}`, { replace: true })
}

/** Names the variant and not its reference: `Red, large › Price`. */
function clashLabel(path: string): string {
  const [list, ref, field] = path.split('.')
  if (list === 'options') return t('panel.product.options')
  if (list !== 'variants' || !ref) return pathLabel(path)
  const variant = [form, original].flatMap(({ value }) => value.variants).find(item => item.ref === ref)
  const name = variant ? variantName(variant) : ''
  return [name || t('panel.product.variants'), ...field ? [pathLabel(field)] : []].join(' › ')
}
const variantName = (variant: ProductForm['variants'][number]) => [...form.value.options, ...original.value.options]
  .filter((option, index, all) => all.findIndex(({ key }) => key === option.key) === index)
  .map(option => pick(option.values.find(value => value.key === variant.options[option.key])?.label ?? {})).filter(Boolean).join('، ')

const title = computed(() => pick(form.value.title) || t(isNew ? 'panel.products.new' : 'panel.product.untitled'))
useHead({ title: () => title.value })

const STATUSES = ['draft', 'active', 'archived'] as const
const status = computed({ get: () => form.value.status, set: value => void (form.value.status = value) })
const choices = computed({
  get: () => ({ options: form.value.options, variants: form.value.variants }),
  set: value => void Object.assign(form.value, value),
})
const flipCategory = (ref: string, on: boolean) => void (form.value.categories = on
  ? [...form.value.categories, ref]
  : form.value.categories.filter(item => item !== ref))
const texts = computed(() => [form.value.title, form.value.shortText, form.value.description, ...form.value.specifications.flatMap(item => [item.label, item.value])])

// Stock changes at once and not with the form.
const adjusting = ref<string | null>(null)
const isAdjusting = computed({ get: () => adjusting.value !== null, set: value => void (value || (adjusting.value = null)) })
const adjustingName = computed(() => {
  const variant = form.value.variants.find(item => item.ref === adjusting.value)
  return [title.value, variant ? variantName(variant) : ''].filter(Boolean).join('، ')
})
const setStock = (variant: string, count: number) => void (stock.value = { ...stock.value, [variant]: count })
const total = computed(() => Object.values(stock.value).reduce((sum, count) => sum + count, 0))

const removing = useAction()
const remove = async () => {
  const yes = await confirm({
    title: { key: 'panel.product.delete.title', values: { name: title.value } },
    lines: [
      { key: 'panel.product.delete.text' },
      ...total.value ? [{ key: 'panel.product.delete.stock' as const, values: { count: total.value } }] : [],
      ...original.value.status === 'archived' ? [] : [{ key: 'panel.product.delete.archive' as const }],
    ],
    confirm: 'panel.delete.forever',
    danger: true,
  })
  if (!yes) return
  const isGone = await removing.act(() => operation('catalog.delete-product', { product: ref_ }))
  if (!isGone) return
  discard()
  done('panel.product.deleted', { name: title.value })
  await navigateTo('/panel/products')
}
async function setStatus(next: ProductForm['status']) {
  const before = original.value.status
  const change = async (value: ProductForm['status']) => {
    const view = await operation('catalog.update-product', { product: ref_, status: value })
    editor.accept(keep(view))
  }
  await change(next).then(() => done('panel.product.archived', {}, () => change(before)), failed)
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
      :back="{ to: '/panel/products', label: t('panel.products.title') }"
    >
      <span
        v-if="!isNew"
        class="badge"
      ><bdi>{{ ref_ }}</bdi></span>
    </PanelHeader>

    <section class="card">
      <PanelChoice
        v-model="status"
        :label="t('panel.field.status')"
        :hint="t(`panel.product.status.${form.status}`)"
        :options="STATUSES.map(value => ({ value, label: t(`panel.option.status.${value}`) }))"
      />
    </section>

    <section class="card">
      <h2>{{ t('panel.product.photos') }}</h2>
      <PanelMediaList v-model="form.media" />
    </section>

    <section class="card">
      <div class="row">
        <h2 class="grow">
          {{ t('panel.product.texts') }}
        </h2>
        <PanelContentLanguage :texts="texts" />
      </div>
      <PanelTranslatedInput
        v-model="form.title"
        :label="t('panel.field.title')"
        :max-length="160"
        :problems="problems"
        path="title"
      />
      <PanelTranslatedInput
        v-model="form.shortText"
        optional
        :label="t('panel.field.shortText')"
        :hint="t('panel.hint.shortText')"
        :max-length="160"
        :problems="problems"
        path="shortText"
      />
      <PanelTranslatedInput
        v-model="form.description"
        optional
        multiline
        :label="t('panel.field.description')"
        :hint="t('panel.hint.product.description')"
        :max-length="20000"
        :problems="problems"
        path="description"
      />
    </section>

    <section class="card">
      <h2>{{ t('panel.product.options') }}</h2>
      <p class="muted">
        {{ t('panel.product.options.text') }}
      </p>
      <PanelOptionEditor
        v-model="choices"
        :problems="problems"
      />
    </section>

    <section class="card">
      <h2>{{ t(form.variants.length > 1 ? 'panel.product.variants' : 'panel.product.price') }}</h2>
      <PanelVariantList
        v-model="form.variants"
        :options="form.options"
        :media="form.media"
        :problems="problems"
        :stock="stock"
        :held="held"
        @stock="adjusting = $event"
      />
    </section>

    <section class="card">
      <h2>{{ t('panel.categories.title') }}</h2>
      <p
        v-if="!flat.length"
        class="muted"
      >
        {{ t('panel.product.categories.none') }}
      </p>
      <div>
        <label
          v-for="item in flat"
          :key="item.ref"
          class="check"
          :style="{ paddingInlineStart: `${(item.depth - 1) * 1.5}rem` }"
        >
          <input
            type="checkbox"
            :checked="form.categories.includes(item.ref)"
            @change="flipCategory(item.ref, ($event.target as HTMLInputElement).checked)"
          >
          <bdi>{{ pick(item.name) }}</bdi>
        </label>
      </div>
    </section>

    <section class="card">
      <h2>{{ t('panel.product.specifications') }}</h2>
      <p class="muted">
        {{ t('panel.product.specifications.text') }}
      </p>
      <div
        v-for="(item, index) in form.specifications"
        :key="index"
        class="specification"
      >
        <PanelTranslatedInput
          v-model="item.label"
          :label="t('panel.field.specification.label')"
          :max-length="80"
          :problems="problems"
          :path="`specifications.${index}.label`"
        />
        <PanelTranslatedInput
          v-model="item.value"
          :label="t('panel.field.specification.value')"
          :max-length="500"
          :problems="problems"
          :path="`specifications.${index}.value`"
        />
        <div class="row">
          <button
            class="button button-icon"
            type="button"
            :disabled="index === 0"
            :aria-label="t('panel.move.up', { name: pick(item.label) })"
            @click="form.specifications = moveItem(form.specifications, index, index - 1)"
          >
            <PanelIcon name="up" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :disabled="index === form.specifications.length - 1"
            :aria-label="t('panel.move.down', { name: pick(item.label) })"
            @click="form.specifications = moveItem(form.specifications, index, index + 1)"
          >
            <PanelIcon name="down" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :aria-label="t('panel.remove.name', { name: pick(item.label) })"
            @click="form.specifications = form.specifications.toSpliced(index, 1)"
          >
            <PanelIcon name="trash" />
          </button>
        </div>
      </div>
      <button
        class="button button-quiet add"
        type="button"
        :disabled="form.specifications.length >= 60"
        @click="form.specifications = [...form.specifications, { label: {}, value: {} }]"
      >
        <PanelIcon name="plus" />{{ t('panel.product.specifications.add') }}
      </button>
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
      v-if="data"
      class="row muted"
    >
      <small class="grow">{{ t('panel.changed.at', { date: date(data.updatedAt, { time: true }) }) }}</small>
      <template v-if="can('catalog.write')">
        <button
          v-if="original.status !== 'archived'"
          class="button button-quiet"
          type="button"
          :disabled="dirty"
          @click="setStatus('archived')"
        >
          {{ t('panel.product.archive') }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          :disabled="removing.busy.value"
          @click="remove"
        >
          <PanelIcon name="trash" />{{ t('panel.product.delete') }}
        </button>
      </template>
      <FormError :message="removing.problem.value" />
    </section>

    <PanelSaveBar
      v-if="can('catalog.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      :clash-label="clashLabel"
      :label="isNew ? t('panel.product.create') : undefined"
      @discard="discard"
    />
    <PanelStockDialog
      v-if="adjusting"
      v-model="isAdjusting"
      :variant="adjusting"
      :name="adjustingName"
      :stock="stock[adjusting] ?? 0"
      :held="held[adjusting] ?? 0"
      @changed="setStock"
    />
  </form>
</template>

<style scoped>
.specification { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); padding-block-end: 1rem; border-block-end: 1px solid var(--color-border); }
@media (min-width: 48rem) { .specification { grid-template-columns: 1fr 2fr auto; align-items: end; } }
.add { justify-self: start; }
</style>
