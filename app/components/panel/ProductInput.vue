<script setup lang="ts">
import type { ProductRow } from '~/composables/useProductRows'

/** One product, by its reference. */
const model = defineModel<string | null | undefined>({ required: true })
const props = defineProps<{ field?: Record<string, unknown>, empty?: null | '' }>()
const { t, pick } = useLanguage()
const operation = useOperation()
const { known, need, remember } = useProductRows()
const { busy, problem, act } = useAction()
const open = ref(false)
const query = ref('')
const found = shallowRef<ProductRow[]>([])
const row = computed(() => model.value ? known.value[model.value] : undefined)

onServerPrefetch(() => need(model.value))
onMounted(() => need(model.value))
watch(model, need)

const search = () => act(async () => {
  found.value = (await operation('catalog.list-products', { query: query.value.trim() || undefined, limit: 20 })).products
})
function show() {
  open.value = true
  void search()
}
function choose(item: ProductRow) {
  remember(item)
  model.value = item.ref
  open.value = false
}
</script>

<template>
  <div class="row">
    <PanelThumb :item="row?.image" />
    <span
      class="grow"
      :class="{ muted: !model }"
    ><bdi>{{ row ? pick(row.title) : model || t('panel.productInput.empty') }}</bdi></span>
    <button
      v-bind="field"
      class="button button-quiet"
      type="button"
      @click="show"
    >
      {{ t(model ? 'panel.change' : 'panel.choose') }}
    </button>
    <button
      v-if="model"
      class="button button-icon"
      type="button"
      :aria-label="t('panel.remove')"
      @click="model = props.empty === undefined ? null : props.empty"
    >
      <PanelIcon name="trash" />
    </button>
    <PanelDialog
      v-model="open"
      :title="t('panel.productInput.title')"
    >
      <form
        class="row"
        role="search"
        @submit.prevent="search"
      >
        <input
          v-model="query"
          class="grow"
          type="search"
          maxlength="200"
          :aria-label="t('panel.products.search')"
          :placeholder="t('panel.products.search')"
        >
        <button class="button button-quiet">
          {{ t('panel.search') }}
        </button>
      </form>
      <FormError :message="problem" />
      <p
        v-if="!busy && !found.length"
        class="muted"
      >
        {{ t('panel.products.none') }}
      </p>
      <ul class="list">
        <li
          v-for="item in found"
          :key="item.ref"
        >
          <button
            type="button"
            class="item choose"
            @click="choose(item)"
          >
            <PanelThumb :item="item.image" />
            <span class="item-text"><bdi>{{ pick(item.title) }}</bdi><small><bdi>{{ item.ref }}</bdi></small></span>
          </button>
        </li>
      </ul>
    </PanelDialog>
  </div>
</template>

<style scoped>
.choose { inline-size: 100%; border: 0; background: none; text-align: start; cursor: pointer; }
</style>
