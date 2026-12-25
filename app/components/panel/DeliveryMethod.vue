<script setup lang="ts">
import { PRICE_TYPES } from '#shared/delivery'
import { countryName } from '#shared/regions'
import type { Province } from '#shared/regions'
import type { DeliveryForm } from '~/forms/selling'
import type { Problem } from '~/utils/failure'

/** One way to deliver: what it is called, what it costs and where it goes. */
const model = defineModel<DeliveryForm>({ required: true })
const props = defineProps<{ provinces: Province[], problems: Record<string, Problem>, path: string, isFirst: boolean, isLast: boolean, startsOpen: boolean }>()
const emit = defineEmits<{ move: [by: -1 | 1], remove: [] }>()
const { t, pick, listed, language } = useLanguage()
const { rials } = useOrderText()

const change = (values: Partial<DeliveryForm>) => void (model.value = { ...model.value, ...values })
const field = <Key extends keyof DeliveryForm>(key: Key) => computed({ get: () => model.value[key], set: value => change({ [key]: value } as Partial<DeliveryForm>) })
const [name, description, price, freeOver, active] = [field('name'), field('description'), field('price'), field('freeOver'), field('active')]
const priceType = computed({ get: () => model.value.priceType as string, set: value => change({ priceType: value as 'fixed' }) })
const area = computed({ get: () => model.value.area as string, set: value => change({ area: value as 'all' }) })
const flip = (id: string, on: boolean) => change({ provinces: on ? [...model.value.provinces, id] : model.value.provinces.filter(item => item !== id) })

const isOpen = ref(props.startsOpen)
const hasProblem = computed(() => Object.keys(props.problems).some(path => path.startsWith(`${props.path}.`)))
watch(hasProblem, (value) => { if (value) isOpen.value = true })
const title = computed(() => pick(model.value.name) || t('panel.selling.method.new'))
const where = computed(() => model.value.area === 'some'
  ? listed(props.provinces.filter(({ id }) => model.value.provinces.includes(id)).slice(0, 3).map(item => item.name[language.value]))
  + (model.value.provinces.length > 3 ? '…' : '')
  : t(`panel.selling.area.${model.value.area}`))
const cost = computed(() => model.value.priceType === 'collect' ? t('panel.orders.collect') : model.value.price === null || Number.isNaN(model.value.price) ? '' : model.value.price ? rials(model.value.price) : t('panel.orders.free'))
</script>

<template>
  <details
    class="method"
    :open="isOpen"
    @toggle="isOpen = ($event.target as HTMLDetailsElement).open"
  >
    <summary>
      <bdi>{{ title }}</bdi>
      <span
        v-if="!model.active"
        class="badge"
      >{{ t('panel.drivers.off') }}</span>
      <small class="muted">{{ [cost, where].filter(Boolean).join(' · ') }}</small>
    </summary>
    <div class="stack">
      <PanelTranslatedInput
        v-model="name"
        :label="t('panel.selling.method.name')"
        :max-length="80"
        :problems="problems"
        :path="`${path}.name`"
      />
      <PanelTranslatedInput
        v-model="description"
        optional
        :label="t('panel.selling.method.description')"
        :hint="t('panel.selling.method.description.hint')"
        :max-length="200"
        :problems="problems"
        :path="`${path}.description`"
      />
      <PanelChoice
        v-model="priceType"
        :label="t('panel.selling.method.priceType')"
        :options="PRICE_TYPES.map(value => ({ value, label: t(`panel.option.priceType.${value}`) }))"
      />
      <div class="columns">
        <PanelField
          v-if="model.priceType === 'fixed'"
          v-slot="{ field: bind }"
          :label="t('panel.selling.method.price')"
          :hint="t('panel.selling.method.price.hint')"
          :problem="problems[`${path}.price`]"
        >
          <PanelMoneyInput
            v-model="price"
            v-bind="bind"
          />
        </PanelField>
        <PanelField
          v-slot="{ field: bind }"
          optional
          :label="t('panel.field.freeOver')"
          :hint="t('panel.selling.method.freeOver.hint')"
          :problem="problems[`${path}.freeOver`]"
        >
          <PanelMoneyInput
            v-model="freeOver"
            v-bind="bind"
          />
        </PanelField>
      </div>
      <PanelChoice
        v-model="area"
        :label="t('panel.selling.area')"
        :options="(model.others.length ? ['all', 'some', 'none'] as const : ['all', 'some'] as const).map(value => ({ value, label: t(`panel.selling.area.${value}`) }))"
      />
      <fieldset
        v-if="model.area === 'some'"
        class="provinces"
      >
        <legend class="visually-hidden">
          {{ t('panel.selling.provinces') }}
        </legend>
        <label
          v-for="(item, index) in provinces"
          :key="item.id"
          class="check"
        >
          <input
            type="checkbox"
            :checked="model.provinces.includes(item.id)"
            :aria-invalid="index === 0 && problems[`${path}.provinces`] ? true : undefined"
            @change="flip(item.id, ($event.target as HTMLInputElement).checked)"
          >
          {{ item.name[language] }}
        </label>
      </fieldset>
      <FormError :message="problems[`${path}.provinces`] ?? null" />
      <p v-if="model.others.length">
        {{ t('panel.selling.area.others', { countries: listed(model.others.map(({ country }) => countryName(country, language))) }) }}
      </p>
      <PanelToggle
        v-model="active"
        :label="t('panel.selling.method.active')"
      />
      <div class="row">
        <button
          class="button button-icon"
          type="button"
          :disabled="isFirst"
          :aria-label="t('panel.move.up', { name: title })"
          @click="emit('move', -1)"
        >
          <PanelIcon name="up" />
        </button>
        <button
          class="button button-icon"
          type="button"
          :disabled="isLast"
          :aria-label="t('panel.move.down', { name: title })"
          @click="emit('move', 1)"
        >
          <PanelIcon name="down" />
        </button>
        <button
          class="button button-quiet end"
          type="button"
          :aria-label="t('panel.remove.name', { name: title })"
          @click="emit('remove')"
        >
          <PanelIcon name="trash" />{{ t('panel.remove') }}
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.method { padding-block: 0.25rem; border-block-end: 1px solid var(--color-border); }
.method > .stack { padding-block: 0.75rem 1rem; }
summary small { display: block; font-weight: 400; }
.provinces { display: grid; gap: 0 1rem; grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr)); margin: 0; padding: 0; border: 0; }
</style>
