<script setup lang="ts">
import type { OptionChoice } from '#shared/options'
import { removedVariants } from '~/forms/product'
import type { VariantForm } from '~/forms/product'
import type { Problem } from '~/utils/failure'

/** Price, stock and code of everything that can be bought of a product. */
const model = defineModel<VariantForm[]>({ required: true })
const props = defineProps<{ options: OptionChoice[], media: string[], problems: Record<string, Problem>, stock: Record<string, number> }>()
const emit = defineEmits<{ stock: [ref: string] }>()
const { t, pick, language } = useLanguage()
const { known } = useMediaItems()
const { confirm } = useConfirm()

const used = computed(() => props.options.filter(option => option.values.length))
const nameOf = (variant: VariantForm) => used.value.map(option =>
  pick(option.values.find(value => value.key === variant.options[option.key])?.label ?? {})).join('، ')
const change = (index: number, values: Partial<VariantForm>) => void (model.value = model.value.with(index, { ...model.value[index]!, ...values }))
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
const copyPrice = () => {
  const [first] = model.value
  if (first) model.value = model.value.map(variant => ({ ...variant, price: first.price, compareAtPrice: first.compareAtPrice }))
}

async function remove(index: number) {
  const next = model.value.toSpliced(index, 1)
  if (removedVariants(model.value, next).length && !await confirm({
    title: { key: 'panel.options.lose.title', values: { count: 1 } },
    lines: [{ key: 'panel.options.lose.text' }],
    confirm: 'panel.options.lose.confirm',
    danger: true,
  })) return
  model.value = next
}

const choosing = ref<number | null>(null)
const images = computed(() => props.media.filter(ref => known.value[ref]?.kind !== 'video'))
const isChoosing = computed({ get: () => choosing.value !== null, set: value => void (value || (choosing.value = null)) })
function chooseImage(image: string | null) {
  if (choosing.value !== null) change(choosing.value, { image })
  choosing.value = null
}
</script>

<template>
  <div class="stack">
    <ul class="variants">
      <li
        v-for="(variant, index) in model"
        :key="variant.ref ?? JSON.stringify(variant.options)"
        class="variant"
      >
        <div
          v-if="used.length"
          class="row"
        >
          <button
            type="button"
            class="image"
            :disabled="!images.length"
            :aria-label="t('panel.variant.image', { name: nameOf(variant) })"
            @click="choosing = index"
          >
            <PanelThumb :item="variant.image ? known[variant.image] : undefined" />
          </button>
          <strong class="grow"><bdi>{{ nameOf(variant) }}</bdi></strong>
          <button
            v-if="model.length > 1"
            class="button button-icon"
            type="button"
            :aria-label="t('panel.remove.name', { name: nameOf(variant) })"
            @click="remove(index)"
          >
            <PanelIcon name="trash" />
          </button>
        </div>
        <div class="columns">
          <PanelField
            v-slot="{ field }"
            :label="t('panel.field.price')"
            :problem="problems[`variants.${index}.price`]"
          >
            <PanelMoneyInput
              :model-value="variant.price"
              v-bind="field"
              @update:model-value="change(index, { price: $event })"
            />
          </PanelField>
          <PanelField
            v-slot="{ field }"
            optional
            :label="t('panel.field.compareAtPrice')"
            :hint="t('panel.hint.compareAtPrice')"
            :problem="problems[`variants.${index}.compareAtPrice`]"
          >
            <PanelMoneyInput
              :model-value="variant.compareAtPrice"
              v-bind="field"
              @update:model-value="change(index, { compareAtPrice: $event })"
            />
          </PanelField>
          <PanelField
            v-if="!variant.ref"
            v-slot="{ field }"
            :label="t('panel.variant.stock.new')"
            :problem="problems[`variants.${index}.stock`]"
          >
            <PanelNumberInput
              :model-value="variant.stock"
              v-bind="field"
              @update:model-value="change(index, { stock: $event })"
            />
          </PanelField>
          <div
            v-else
            class="field"
          >
            <span class="field-label">{{ t('panel.field.stock') }}</span>
            <div class="row">
              <span class="count">{{ number(stock[variant.ref] ?? 0) }}</span>
              <button
                class="button button-quiet"
                type="button"
                @click="emit('stock', variant.ref)"
              >
                {{ t('panel.stock.change') }}
              </button>
            </div>
          </div>
          <PanelField
            v-slot="{ field }"
            optional
            :label="t('panel.field.sku')"
            :hint="t('panel.hint.sku')"
            :problem="problems[`variants.${index}.sku`]"
          >
            <input
              v-bind="field"
              :value="variant.sku"
              maxlength="60"
              dir="ltr"
              autocomplete="off"
              @input="change(index, { sku: ($event.target as HTMLInputElement).value })"
            >
          </PanelField>
        </div>
        <div class="row">
          <PanelToggle
            :model-value="variant.active"
            :label="t('panel.variant.active')"
            @update:model-value="change(index, { active: $event })"
          />
          <button
            v-if="index === 0 && model.length > 1"
            class="button-link end"
            type="button"
            @click="copyPrice"
          >
            {{ t('panel.variant.samePrice') }}
          </button>
        </div>
      </li>
    </ul>

    <PanelDialog
      v-model="isChoosing"
      :title="t('panel.variant.image.title')"
    >
      <p>{{ t('panel.variant.image.text') }}</p>
      <div class="row">
        <button
          v-for="ref in images"
          :key="ref"
          type="button"
          class="image"
          :aria-label="known[ref]?.name ?? ref"
          @click="chooseImage(ref)"
        >
          <PanelThumb
            :item="known[ref]"
            size="medium"
          />
        </button>
      </div>
      <button
        class="button button-quiet"
        type="button"
        @click="chooseImage(null)"
      >
        {{ t('panel.variant.image.none') }}
      </button>
    </PanelDialog>
  </div>
</template>

<style scoped>
.variants { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
.variant { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); }
.variant + .variant { padding-block-start: 1rem; border-block-start: 1px solid var(--color-border); }
.image { padding: 0; border: 0; border-radius: 10px; background: none; cursor: pointer; }
.image:disabled { cursor: default; }
.count { font-size: 1.25rem; font-weight: 600; min-inline-size: 2ch; }
</style>
