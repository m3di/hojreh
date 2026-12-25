<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'

/** Says why customers cannot order yet, each reason with the page that solves it. Nothing when all is well. */
const props = defineProps<{ check: Pick<OperationOutput<'selling.check'>, 'blockers'>, /** Where the reader is already. */ here?: string }>()
const { t } = useLanguage()
const can = useCan()

const PAGES = {
  'nothing-to-sell': { to: '/panel/products', permission: 'catalog.read' },
  'no-delivery': { to: '/panel/selling', permission: 'settings.write' },
  'no-payment': { to: '/panel/payment-methods', permission: 'drivers.manage' },
  'only-test-payment': { to: '/panel/payment-methods', permission: 'drivers.manage' },
  'paused': { to: '/panel/selling', permission: 'settings.write' },
} as const
const rows = computed(() => props.check.blockers.map((name) => {
  const { to, permission } = PAGES[name]
  return { name, may: can(permission), to: can(permission) && props.here !== to ? to : null }
}))
/** Test payments let people order, just not for real. */
const isClosed = computed(() => props.check.blockers.some(name => name !== 'only-test-payment'))
</script>

<template>
  <section
    v-if="check.blockers.length"
    class="note note-warning stack"
  >
    <h2 class="row">
      <PanelIcon name="warning" /><span class="grow">{{ t(isClosed ? 'panel.selling.closed' : 'panel.selling.testing') }}</span>
    </h2>
    <ul class="list">
      <li
        v-for="row in rows"
        :key="row.name"
      >
        <NuxtLink
          v-if="row.to"
          :to="row.to"
          class="item"
        >
          <span class="item-text">{{ t(`panel.selling.blocker.${row.name}`) }}</span>
          <PanelIcon name="next" />
        </NuxtLink>
        <span
          v-else
          class="item"
        >
          <span class="item-text">
            {{ t(`panel.selling.blocker.${row.name}`) }}
            <small v-if="!row.may">{{ t('panel.selling.blocker.owner') }}</small>
          </span>
        </span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.panel .list > li { border-color: currentcolor; }
.panel .item { min-block-size: 48px; }
.panel .item small { color: inherit; }
</style>
