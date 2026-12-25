<script setup lang="ts">
import { panelGroups } from '~/navigation'

/** The menu: beside the page on wide screens, in a drawer on narrow ones. */
const emit = defineEmits<{ follow: [] }>()
const { t, language } = useLanguage()
const can = useCan()
const route = useRoute()
const waiting = useWaitingApprovals()
const orders = useWaitingOrders()
/** What waits behind a link: things that are wrong in red, work in the brand's color. */
const badges = computed<Record<string, { count: number, tone: string }[]>>(() => ({
  '/panel/approvals': [{ count: waiting.value, tone: 'badge-brand' }],
  '/panel/orders': orders.value
    ? [
        { count: orders.value.attention + orders.value.unknownPayments, tone: 'badge-bad' },
        { count: orders.value.transfer + orders.value.sending, tone: 'badge-brand' },
      ]
    : [],
}))

const groups = computed(() => panelGroups
  .map(group => ({ ...group, links: group.links.filter(link => can(link.permission)) }))
  .filter(group => group.links.length))
const isHere = (to: string) => to === '/panel' ? route.path === to : route.path === to || route.path.startsWith(`${to}/`)
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
</script>

<template>
  <nav
    class="nav"
    :aria-label="t('panel.nav')"
  >
    <div
      v-for="group in groups"
      :key="group.id"
      class="group"
    >
      <p
        v-if="group.label"
        class="heading"
      >
        {{ t(group.label) }}
      </p>
      <NuxtLink
        v-for="link in group.links"
        :key="link.to"
        :to="link.to"
        class="link"
        :class="{ here: isHere(link.to) }"
        :aria-current="isHere(link.to) ? 'page' : undefined"
        @click="emit('follow')"
      >
        <PanelIcon :name="link.icon" />
        <span class="name">{{ t(link.label) }}</span>
        <span
          v-for="{ count, tone } in badges[link.to]?.filter(badge => badge.count)"
          :key="tone"
          class="badge"
          :class="tone"
        >{{ number(count) }}<span class="visually-hidden">{{ ' ' }}{{ t(tone === 'badge-bad' ? 'panel.nav.wrong' : 'panel.nav.waiting') }}</span></span>
      </NuxtLink>
    </div>
  </nav>
</template>

<style scoped>
.nav, .group { display: grid; gap: 0.125rem; }
.group + .group { margin-block-start: 0.75rem; }
.panel .heading { padding-inline: 0.75rem; color: var(--color-text-muted); font-size: 0.8125rem; }
.link {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-block-size: 44px;
  padding-inline: 0.75rem;
  border-radius: 10px;
  color: var(--color-text);
  text-decoration: none;
}
.name { flex: 1; }
.here { background: var(--color-primary-soft); color: var(--color-on-primary-soft); font-weight: 600; }
@media (hover: hover) { .link:not(.here):hover { background: var(--color-surface-sunken); } }
</style>
