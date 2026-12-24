<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick, date } = useLanguage()
const operation = useOperation()
const can = useCan()
const shop = useShop()
const staff = useStaff()
const { actorName, operationName, targetName } = useActivityText()
const { done } = useToast()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.title') })

/** Only how many: the lists themselves are one tap away. */
const count = (filter: { stock?: 'out' | 'low', missingLanguage?: 'fa' | 'en', missingText?: 'title' | 'description' }) =>
  operation('catalog.list-products', { ...filter, limit: 1 }).then(({ total }) => total)

const missingTexts = computed(() => (['title', 'description'] as const).flatMap(missingText =>
  shop.value.settings.languages.enabled.map(missingLanguage => ({ missingLanguage, missingText }))))

const { data, error, refresh } = await useAsyncData('panel-home', async () => {
  const [settings, products, out, low, categories, compared, media, waiting, connections, audit, ...missing] = await Promise.all([
    operation('settings.get', {}),
    count({}),
    count({ stock: 'out' }),
    count({ stock: 'low' }),
    operation('catalog.list-categories', {}).then(({ categories }) => categories.length),
    operation('theme.compare', {}).then(({ count, liveVersion }) => ({ count, liveVersion })),
    operation('media.list', { missingAlt: true, limit: 1 }).then(({ items }) => items.length),
    can('mcp.connect') ? operation('approvals.list', { status: 'waiting', limit: 50 }).then(list => list.length) : 0,
    can('mcp.connect') ? operation('connections.list', {}).then(({ connections }) => connections.length) : 0,
    can('audit.read') ? operation('audit.list', { limit: 6 }) : [],
    ...missingTexts.value.map(count),
  ])
  return {
    named: settings.revision > 0, products, out, low, categories, compared, media, waiting, connections,
    missing: missingTexts.value.map((filter, index) => ({ ...filter, count: missing[index]! })),
    audit: audit.map(({ id, operation: name, target, actorLabel, at }) => ({ id, name, target, actorLabel, at })),
  }
}, { deep: false })

const attention = computed(() => {
  const { value } = data
  if (!value) return []
  return [
    { id: 'waiting', count: value.waiting, to: '/panel/approvals', icon: 'approvals' as const, text: t('panel.home.waiting', { count: value.waiting }) },
    { id: 'out', count: value.out, to: '/panel/stock?stock=out', icon: 'warning' as const, text: t('panel.home.out', { count: value.out }) },
    { id: 'low', count: value.low, to: '/panel/stock?stock=low', icon: 'stock' as const, text: t('panel.home.low', { count: value.low }) },
    ...value.missing.map(({ missingLanguage: code, missingText: part, count }) => ({
      id: `${part}-${code}`, count, to: `/panel/products?missing=${code}&part=${part}`, icon: 'edit' as const,
      text: t(`panel.home.missing.${part}`, { count, language: LANGUAGES[code].name }),
    })),
    { id: 'draft', count: value.compared.count, to: '/panel/theme', icon: 'theme' as const, text: t('panel.theme.unpublished', { count: value.compared.count }) },
    { id: 'media', count: value.media, to: '/panel/media?alt=missing', icon: 'media' as const, text: t('panel.home.alt') },
  ].filter(item => item.count > 0)
})

const steps = computed(() => {
  const { value } = data
  if (!value) return []
  return [
    { id: 'name', isDone: value.named, to: '/panel/settings', can: 'settings.write' as const },
    { id: 'category', isDone: value.categories > 0, to: '/panel/categories/new', can: 'catalog.write' as const },
    { id: 'product', isDone: value.products > 0, to: '/panel/products/new', can: 'catalog.write' as const },
    { id: 'look', isDone: value.compared.liveVersion > 0, to: '/panel/theme', can: 'theme.write' as const },
    { id: 'agent', isDone: value.connections > 0, to: '/panel/connections', can: 'mcp.connect' as const },
  ].filter(step => can(step.can))
})
const left = computed(() => steps.value.filter(step => !step.isDone).length)

const loadSample = () => act(async () => {
  await operation('catalog.load-demo', {})
  await refresh()
  done('panel.home.sample.done')
})
</script>

<template>
  <PanelFailed
    v-if="error || !data"
    :error="error"
    @retry="refresh()"
  />
  <div
    v-else
    class="stack-wide"
  >
    <PanelHeader :title="t('panel.home.title', { name: staff?.name ?? '' })" />
    <PanelVersion />

    <section
      v-if="left"
      class="card"
    >
      <h2>{{ t('panel.home.steps') }}</h2>
      <ol class="list">
        <li
          v-for="step in steps"
          :key="step.id"
        >
          <NuxtLink
            :to="step.to"
            class="item"
          >
            <span
              class="mark"
              :class="{ checked: step.isDone }"
            ><PanelIcon
              v-if="step.isDone"
              name="check"
            /></span>
            <span class="item-text">
              <strong>{{ t(`panel.home.step.${step.id as 'name'}`) }}</strong>
              <span
                v-if="step.isDone"
                class="visually-hidden"
              >{{ t('panel.home.step.done') }}</span>
              <small v-else>{{ t(`panel.home.step.${step.id as 'name'}.text`) }}</small>
            </span>
            <PanelIcon name="next" />
          </NuxtLink>
        </li>
      </ol>
      <div
        v-if="!data.products && can('catalog.write')"
        class="note stack"
      >
        <p>{{ t('panel.home.sample.text') }}</p>
        <FormError :message="problem" />
        <button
          class="button button-quiet start"
          type="button"
          :disabled="busy"
          @click="loadSample"
        >
          {{ t(busy ? 'panel.home.sample.busy' : 'panel.home.sample') }}
        </button>
      </div>
    </section>

    <section class="card">
      <h2>{{ t('panel.home.attention') }}</h2>
      <p
        v-if="!attention.length"
        class="muted"
      >
        {{ t('panel.home.attention.none') }}
      </p>
      <ul class="list">
        <li
          v-for="item in attention"
          :key="item.id"
        >
          <NuxtLink
            :to="item.to"
            class="item"
          >
            <PanelIcon :name="item.icon" />
            <span class="item-text">{{ item.text }}</span>
            <PanelIcon name="next" />
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section
      v-if="data.audit.length"
      class="card"
    >
      <div class="row">
        <h2 class="grow">
          {{ t('panel.audit.title') }}
        </h2>
        <NuxtLink to="/panel/activity">
          {{ t('panel.home.activity.all') }}
        </NuxtLink>
      </div>
      <ul class="list">
        <li
          v-for="row in data.audit"
          :key="row.id"
          class="item"
        >
          <span class="item-text">
            {{ operationName(row.name) }} · <bdi>{{ targetName(row.target) }}</bdi>
            <small><bdi>{{ actorName(row.actorLabel) }}</bdi> · {{ date(row.at, { time: true }) }}</small>
          </span>
        </li>
      </ul>
    </section>
    <p class="muted">
      {{ t('panel.home.shop', { name: pick(shop.settings.name), count: data.products }) }}
    </p>
  </div>
</template>

<style scoped>
.mark { display: grid; flex: none; place-items: center; inline-size: 2rem; block-size: 2rem; border: 2px solid var(--color-border-control); border-radius: 50%; }
.mark.checked { border-color: var(--color-success); background: var(--color-success); color: var(--color-on-success); }
.start { justify-self: start; }
</style>
