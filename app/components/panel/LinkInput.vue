<script setup lang="ts">
/** Where something leads: a category, a product, a page of the shop's own or any address. Nobody has to know how that is written. */
const model = defineModel<string>({ required: true })
const props = defineProps<{ field?: Record<string, unknown>, optional?: boolean }>()
const { t, pick } = useLanguage()
const operation = useOperation()
/** Shared by all links on a page. Without the permission to read them there is only what is chosen already. */
const { data: pages } = useAsyncData('panel-link-pages', () => operation('pages.list', {}).then(({ pages }) => pages, () => []), { deep: false })

const PAGES = { products: '/products', search: '/search', order: '/order' } as const
const isShopPage = (value: string): value is keyof typeof PAGES => Object.hasOwn(PAGES, value)
const kinds = ['page', 'category', 'product', 'products', 'search', 'order', 'address'] as const
type Kind = typeof kinds[number] | ''

function kindOf(value: string): Kind {
  if (!value) return ''
  if (/^T-\d+$/.test(value)) return 'page'
  if (/^C-\d+$/.test(value)) return 'category'
  if (/^P-\d+$/.test(value)) return 'product'
  return Object.keys(PAGES).filter(isShopPage).find(page => PAGES[page] === value) ?? 'address'
}
/** Chosen before there is a value for it. */
const kind = ref<Kind>(kindOf(model.value))
watch(model, (value) => { if (value && !(kind.value === 'address' && kindOf(value) !== 'address')) kind.value = kindOf(value) })

function choose(event: Event) {
  kind.value = (event.target as HTMLSelectElement).value as Kind
  model.value = isShopPage(kind.value) ? PAGES[kind.value] : ''
}
const reference = computed({ get: () => model.value || null, set: value => void (model.value = value ?? '') })
</script>

<template>
  <div class="link-input">
    <select
      v-bind="field"
      :value="kind"
      @change="choose"
    >
      <option value="">
        {{ t(props.optional ? 'panel.none' : 'panel.link.choose') }}
      </option>
      <option
        v-for="value in kinds"
        :key="value"
        :value="value"
      >
        {{ t(`panel.link.${value}`) }}
      </option>
    </select>
    <select
      v-if="kind === 'page'"
      v-model="reference"
      :aria-label="t('panel.link.page')"
    >
      <option :value="null">
        {{ t(pages?.length ? 'panel.link.choose' : 'panel.link.page.none') }}
      </option>
      <option
        v-for="page in pages"
        :key="page.ref"
        :value="page.ref"
      >
        {{ page.status === 'draft' ? t('panel.link.page.draft', { name: pick(page.title) }) : pick(page.title) }}
      </option>
    </select>
    <PanelCategoryInput
      v-else-if="kind === 'category'"
      v-model="reference"
      :aria-label="t('panel.link.category')"
      :empty-label="t('panel.link.choose')"
    />
    <PanelProductInput
      v-else-if="kind === 'product'"
      v-model="reference"
    />
    <input
      v-else-if="kind === 'address'"
      v-model.trim="model"
      dir="ltr"
      inputmode="url"
      maxlength="500"
      placeholder="https://"
      :aria-label="t('panel.link.address')"
    >
  </div>
</template>

<style scoped>
.link-input { display: grid; gap: 0.5rem; grid-template-columns: minmax(0, 1fr); }
</style>
