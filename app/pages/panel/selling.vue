<script setup lang="ts">
import { WEEKDAYS } from '#shared/selling'
import type { Selling } from '#shared/selling'
import { checkSelling, newDelivery, toDelivery, toSellingForm } from '~/forms/selling'
import type { DeliveryForm, SellingForm } from '~/forms/selling'
import { moveItem } from '~/forms/values'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
const can = useCan()
const shop = useShop()
const { done } = useToast()
useHead({ title: () => t('panel.selling.title') })

const { data, error, refresh } = await useAsyncData('panel-selling', async () => {
  const [selling, check] = await Promise.all([operation('selling.get', {}), operation('selling.check', {})])
  return { ...selling, check }
}, { deep: false })
const check = ref(data.value?.check ?? null)
const version = ({ doc, revision }: { doc: Selling, revision: number }) => ({ doc: toSellingForm(doc), revision })
const EMPTY: SellingForm = {
  ordering: { open: true, message: {} }, limits: { minimum: 0, perItem: 10, openPerPhone: 3, unpaidPerAddress: 10 },
  hold: { onlineMinutes: 30, transferHours: 24, checkDays: 3 }, workingDays: [], delivery: [],
}
const { form, dirty, busy, problem, problems, clash, submit, discard } = useEditor<SellingForm>({
  start: data.value ? version(data.value) : { doc: EMPTY, revision: 0 },
  load: async () => version(await operation('selling.get', {})),
  check: checkSelling,
  async save(patch, expectedRevision, doc) {
    const saved = version(await operation('selling.update', { patch: { ...patch, ...patch.delivery ? { delivery: toDelivery(doc.delivery) } : {} }, expectedRevision }))
    done('panel.selling.saved')
    check.value = await operation('selling.check', {}).catch(() => check.value)
    return saved
  },
})

const opened = ref<string | null>(null)
function add(id: 'post' | 'courier' | 'method') {
  const names = Object.fromEntries(shop.value.settings.languages.enabled.map(code => [code, { post: { fa: 'پست', en: 'Post' }, courier: { fa: 'پیک', en: 'Courier' }, method: {} }[id]] as const)
    .flatMap(([code, name]) => code in name ? [[code, name[code as keyof typeof name]]] : []))
  const method = newDelivery(id, form.value.delivery.map(item => item.id), { name: names, ...id === 'courier' ? { area: 'some' } : {} })
  form.value.delivery = [...form.value.delivery, method]
  opened.value = method.id
}
const setMethod = (index: number, method: DeliveryForm) => void (form.value.delivery = form.value.delivery.with(index, method))
const flipDay = (day: typeof WEEKDAYS[number], on: boolean) =>
  void (form.value.workingDays = WEEKDAYS.filter(item => item === day ? on : form.value.workingDays.includes(item)))
</script>

<template>
  <PanelFailed
    v-if="error || !data"
    :error="error"
    @retry="refresh()"
  />
  <form
    v-else
    class="stack-wide"
    novalidate
    @submit.prevent="submit"
  >
    <PanelHeader
      :title="t('panel.selling.title')"
      :text="t('panel.selling.intro')"
    />
    <PanelSellingState
      v-if="check"
      :check="check"
      here="/panel/selling"
    />

    <fieldset
      class="whole stack-wide"
      :disabled="!can('settings.write')"
    >
      <section class="card">
        <div class="row">
          <h2 class="grow">
            {{ t('panel.selling.delivery') }}
          </h2>
          <PanelContentLanguage :texts="[form.ordering.message, ...form.delivery.flatMap(item => [item.name, item.description])]" />
        </div>
        <p
          v-if="!form.delivery.length"
          class="muted"
        >
          {{ t('panel.selling.delivery.none') }}
        </p>
        <div v-else>
          <PanelDeliveryMethod
            v-for="(method, index) in form.delivery"
            :key="method.id"
            :model-value="method"
            :provinces="data.provinces.IR ?? []"
            :problems="problems"
            :path="`delivery.${index}`"
            :is-first="index === 0"
            :is-last="index === form.delivery.length - 1"
            :starts-open="opened === method.id"
            @update:model-value="setMethod(index, $event)"
            @move="form.delivery = moveItem(form.delivery, index, index + $event)"
            @remove="form.delivery = form.delivery.toSpliced(index, 1)"
          />
        </div>
        <div class="row">
          <button
            v-for="id in (['post', 'courier', 'method'] as const)"
            :key="id"
            class="button button-quiet"
            type="button"
            :disabled="form.delivery.length >= 20"
            @click="add(id)"
          >
            <PanelIcon name="plus" />{{ t(`panel.selling.add.${id}`) }}
          </button>
        </div>
      </section>

      <section class="card">
        <h2>{{ t('panel.selling.ordering') }}</h2>
        <PanelToggle
          v-model="form.ordering.open"
          :label="t('panel.selling.open')"
          :hint="t(form.ordering.open ? 'panel.selling.open.on' : 'panel.selling.open.off')"
        />
        <PanelTranslatedInput
          v-if="!form.ordering.open"
          v-model="form.ordering.message"
          optional
          multiline
          :label="t('panel.selling.message')"
          :hint="t('panel.selling.message.hint')"
          :max-length="300"
          :problems="problems"
          path="ordering.message"
        />
        <PanelField
          v-slot="{ field }"
          :label="t('panel.selling.minimum')"
          :hint="t('panel.selling.minimum.hint')"
          :problem="problems['limits.minimum']"
        >
          <PanelMoneyInput
            v-model="form.limits.minimum"
            v-bind="field"
          />
        </PanelField>
        <PanelField
          v-slot="{ field }"
          :label="t('panel.field.perItem')"
          :hint="t('panel.selling.perItem.hint')"
          :problem="problems['limits.perItem']"
        >
          <PanelNumberInput
            v-model="form.limits.perItem"
            v-bind="field"
          />
        </PanelField>
      </section>

      <section class="card">
        <h2>{{ t('panel.selling.hold') }}</h2>
        <p class="muted">
          {{ t('panel.selling.hold.text') }}
        </p>
        <div class="columns">
          <PanelField
            v-for="key in (['onlineMinutes', 'transferHours', 'checkDays'] as const)"
            :key="key"
            v-slot="{ field }"
            :label="t(`panel.field.${key}`)"
            :hint="t(`panel.selling.${key}.hint`)"
            :problem="problems[`hold.${key}`]"
          >
            <PanelNumberInput
              v-model="form.hold[key]"
              v-bind="field"
            />
          </PanelField>
        </div>
        <fieldset class="days">
          <legend class="field-label">
            {{ t('panel.field.workingDays') }}
          </legend>
          <label
            v-for="(day, index) in WEEKDAYS"
            :key="day"
            class="check"
          >
            <input
              type="checkbox"
              :checked="form.workingDays.includes(day)"
              :aria-invalid="index === 0 && problems.workingDays ? true : undefined"
              @change="flipDay(day, ($event.target as HTMLInputElement).checked)"
            >
            {{ t(`panel.option.workingDays.${day}`) }}
          </label>
        </fieldset>
        <FormError :message="problems.workingDays ?? null" />
      </section>

      <details class="card">
        <summary>{{ t('panel.selling.abuse') }}</summary>
        <div class="stack">
          <p class="muted">
            {{ t('panel.selling.abuse.text') }}
          </p>
          <PanelField
            v-for="key in (['openPerPhone', 'unpaidPerAddress'] as const)"
            :key="key"
            v-slot="{ field }"
            :label="t(`panel.field.${key}`)"
            :hint="t(`panel.selling.${key}.hint`)"
            :problem="problems[`limits.${key}`]"
          >
            <PanelNumberInput
              v-model="form.limits[key]"
              v-bind="field"
            />
          </PanelField>
        </div>
      </details>
    </fieldset>

    <PanelSaveBar
      v-if="can('settings.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      @discard="discard"
    />
  </form>
</template>

<style scoped>
.whole { margin: 0; padding: 0; border: 0; }
.days { display: flex; flex-wrap: wrap; gap: 0 1.25rem; margin: 0; padding: 0; border: 0; }
</style>
