<script setup lang="ts">
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { checkDiscount, discountState, emptyDiscount, toDiscountForm } from '~/forms/discount'
import type { DiscountForm } from '~/forms/discount'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const { rials, number } = useOrderText()
const { label } = useFieldText()
const route = useRoute()
const operation = useOperation()
const can = useCan()
const { confirm } = useConfirm()
const { done } = useToast()

const ref_ = String(route.params.discount)
const isNew = ref_ === 'new'
const { data, error, refresh } = await useAsyncData(`panel-discount-${ref_}`, () =>
  isNew ? Promise.resolve(null) : operation('discounts.get', { discount: ref_ }), { deep: false })

type View = Serialized<OperationOutput<'discounts.create'>>
const version = (view: View) => ({ doc: toDiscountForm(view), revision: view.revision })
const created = ref<string | null>(null)
const target = computed(() => created.value ?? ref_)
const numbers = (form: DiscountForm) => ({ ...form, code: form.code.trim(), value: form.value!, minimum: form.minimum ?? 0 })
const { form, original, dirty, busy, problem, problems, clash, isNew: isUnsaved, submit, discard, accept } = useEditor<DiscountForm>({
  start: data.value ? version(data.value) : { doc: emptyDiscount(), revision: 0 },
  load: async () => version(await operation('discounts.get', { discount: target.value })),
  check: checkDiscount,
  explain: (failure): Record<string, Problem> => apiFailure(failure).details?.reason === 'code_taken' ? { code: { key: 'errors.reason.code_taken' } } : {},
  create: !isNew
    ? undefined
    : async (doc) => {
      const view = await operation('discounts.create', numbers(doc))
      created.value = view.ref
      return version(view)
    },
  async save(patch, expectedRevision) {
    // What a code takes off never changes, so only its conditions are sent. Null means "no limit" here, except for the minimum.
    const { code: _code, kind: _kind, value: _value, ...conditions } = patch
    const view = await operation('discounts.update', {
      discount: target.value, expectedRevision, ...conditions, ...'minimum' in conditions ? { minimum: Number(conditions.minimum ?? 0) } : {},
    } as OperationInput<'discounts.update'>)
    if (!isNew) done('panel.discounts.saved', { code: view.code })
    return version(view)
  },
})
const title = computed(() => isUnsaved.value ? t('panel.discounts.new') : original.value.code)
useHead({ title: () => title.value })

async function save() {
  await submit()
  if (!isNew || isUnsaved.value || dirty.value) return
  done('panel.discounts.created', { code: form.value.code })
  await navigateTo('/panel/discounts')
}

const kind = computed({ get: () => form.value.kind as string, set: (value) => {
  form.value.kind = value as 'percent'
  form.value.value = null
} })
const state = computed(() => discountState({ ...original.value, used: data.value?.used }))
const other = useAction()
const setActive = (active: boolean) => other.act(async () => {
  accept(version(await operation('discounts.update', { discount: ref_, active })))
  done(active ? 'panel.discounts.started' : 'panel.discounts.stopped', { code: original.value.code })
})
async function remove() {
  if (!await confirm({
    title: { key: 'panel.discounts.delete.title', values: { code: original.value.code } },
    lines: [{ key: 'panel.discounts.delete.text' }],
    confirm: 'panel.delete.forever',
    danger: true,
  })) return
  if (!await other.act(() => operation('discounts.delete', { discount: ref_ }))) return
  discard()
  done('panel.discounts.deleted', { code: original.value.code })
  await navigateTo('/panel/discounts')
}
const name = (key: string) => label({ key, path: key }, 'discount')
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
      :back="{ to: '/panel/discounts', label: t('panel.discounts.title') }"
    >
      <span
        v-if="!isNew"
        class="badge"
        :class="{ 'badge-good': state === 'on' }"
      >{{ t(`panel.discounts.state.${state}`) }}</span>
    </PanelHeader>

    <section class="card">
      <template v-if="isUnsaved">
        <PanelField
          v-slot="{ field }"
          :label="name('code')"
          :hint="t('panel.discounts.code.hint')"
          :problem="problems.code"
        >
          <input
            v-bind="field"
            v-model="form.code"
            dir="ltr"
            maxlength="30"
            autocomplete="off"
            autocapitalize="characters"
          >
        </PanelField>
        <PanelChoice
          v-model="kind"
          :label="t('panel.discounts.kind')"
          :options="(['percent', 'amount'] as const).map(value => ({ value, label: t(`panel.option.kind.${value}`) }))"
        />
        <PanelField
          v-slot="{ field }"
          :label="t(form.kind === 'percent' ? 'panel.discounts.value.percent' : 'panel.discounts.value.amount')"
          :hint="t('panel.discounts.value.hint')"
          :problem="problems.value"
        >
          <PanelNumberInput
            v-if="form.kind === 'percent'"
            v-model="form.value"
            v-bind="field"
          />
          <PanelMoneyInput
            v-else
            v-model="form.value"
            v-bind="field"
          />
        </PanelField>
      </template>
      <template v-else>
        <p>
          <strong>{{ form.kind === 'percent' ? t('panel.discounts.percent', { value: form.value ?? 0 }) : rials(form.value ?? 0) }}</strong>
          · {{ t('panel.discounts.used', { count: number(data?.used ?? 0) }) }}
        </p>
        <p class="muted">
          {{ t('panel.discounts.value.fixed') }}
        </p>
      </template>
    </section>

    <section class="card">
      <h2>{{ t('panel.discounts.conditions') }}</h2>
      <PanelField
        v-slot="{ field }"
        optional
        :label="name('minimum')"
        :hint="t('panel.discounts.minimum.hint')"
        :problem="problems.minimum"
      >
        <PanelMoneyInput
          v-model="form.minimum"
          v-bind="field"
        />
      </PanelField>
      <div class="columns">
        <PanelDateInput
          v-model="form.startsAt"
          :label="name('startsAt')"
          :none="t(isNew ? 'panel.discounts.start.now' : 'panel.discounts.start.none')"
        />
        <PanelDateInput
          v-model="form.endsAt"
          end
          :label="t('panel.discounts.lastDay')"
          :none="t('panel.discounts.end.none')"
          :problem="problems.endsAt"
        />
      </div>
      <div class="columns">
        <PanelField
          v-slot="{ field }"
          optional
          :label="name('phoneLimit')"
          :hint="t('panel.discounts.limit.hint')"
          :problem="problems.phoneLimit"
        >
          <PanelNumberInput
            v-model="form.phoneLimit"
            v-bind="field"
          />
        </PanelField>
        <PanelField
          v-slot="{ field }"
          optional
          :label="name('totalLimit')"
          :hint="t('panel.discounts.limit.hint')"
          :problem="problems.totalLimit"
        >
          <PanelNumberInput
            v-model="form.totalLimit"
            v-bind="field"
          />
        </PanelField>
      </div>
    </section>

    <section
      v-if="!isNew && can('discounts.write')"
      class="row"
    >
      <button
        class="button button-quiet"
        type="button"
        :disabled="other.busy.value || dirty"
        @click="setActive(!original.active)"
      >
        {{ t(original.active ? 'panel.discounts.stop' : 'panel.discounts.start') }}
      </button>
      <button
        class="button button-quiet"
        type="button"
        :disabled="other.busy.value"
        @click="remove"
      >
        <PanelIcon name="trash" />{{ t('panel.discounts.delete') }}
      </button>
      <FormError :message="other.problem.value" />
    </section>

    <PanelSaveBar
      v-if="can('discounts.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      :label="isNew ? t('panel.discounts.create') : undefined"
      @discard="discard"
    />
  </form>
</template>
