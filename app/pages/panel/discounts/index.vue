<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { discountState } from '~/forms/discount'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const { rials, number } = useOrderText()
const operation = useOperation()
const can = useCan()
useHead({ title: () => t('panel.discounts.title') })

type Row = Serialized<OperationOutput<'discounts.list'>>['discounts'][number]
const { data, error, refresh } = await useAsyncData('panel-discounts', () => operation('discounts.list', { limit: 50 }), { deep: false })
const extra = shallowRef<Row[]>([])
const next = ref(data.value?.next ?? null)
watch(data, (value) => {
  extra.value = []
  next.value = value?.next ?? null
})
const rows = computed(() => [...data.value?.discounts ?? [], ...extra.value])
const { busy, problem, act } = useAction()
const more = () => act(async () => {
  const page = await operation('discounts.list', { before: next.value!, limit: 50 })
  extra.value = [...extra.value, ...page.discounts]
  next.value = page.next
})
/** The last day on which it works, not the moment after. */
const lastDay = (endsAt: string) => date(new Date(endsAt).getTime() - 1)
const TONES = { 'on': 'badge-good', 'later': 'badge-brand', 'off': '', 'ended': '', 'used-up': '' }
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.discounts.title')"
      :text="t('panel.discounts.intro')"
    >
      <NuxtLink
        v-if="can('discounts.write')"
        to="/panel/discounts/new"
        class="button"
      >
        <PanelIcon name="plus" />{{ t('panel.discounts.new') }}
      </NuxtLink>
    </PanelHeader>
    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <p
        v-if="!rows.length"
        class="card"
      >
        {{ t('panel.discounts.none') }}
      </p>
      <ul
        v-else
        class="list card"
      >
        <li
          v-for="row in rows"
          :key="row.ref"
        >
          <NuxtLink
            :to="`/panel/discounts/${row.ref}`"
            class="item"
          >
            <span class="item-text">
              <strong><bdi>{{ row.code }}</bdi></strong>
              · {{ row.kind === 'percent' ? t('panel.discounts.percent', { value: row.value }) : rials(row.value) }}
              <small>
                {{ t('panel.discounts.used', { count: number(row.used ?? 0) }) }}<template v-if="row.totalLimit">{{ ' ' }}{{ t('panel.discounts.used.of', { count: number(row.totalLimit) }) }}</template>
                <template v-if="row.endsAt"> · {{ t('panel.discounts.until', { date: lastDay(row.endsAt) }) }}</template>
              </small>
            </span>
            <span
              class="badge"
              :class="TONES[discountState(row)]"
            >{{ t(`panel.discounts.state.${discountState(row)}`) }}</span>
            <PanelIcon name="next" />
          </NuxtLink>
        </li>
      </ul>
      <FormError :message="problem" />
      <button
        v-if="next"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="more"
      >
        {{ t('panel.more') }}
      </button>
    </template>
  </div>
</template>
