<script setup lang="ts">
import type { Permission } from '#shared/permissions'
import type { Problem } from '~/utils/failure'
import type { MessageKey } from '~/utils/messages'

/** Where an app sends a person to let it in: the authorization endpoint of OAuth. */
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const staff = useStaff()
const route = useRoute()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.connect.title') })

const { data, error } = await useFetch('/api/panel/connect', { query: route.query })
const chosen = ref<Permission[]>(data.value?.scopes.filter(item => item.asked).map(item => item.scope) ?? [])

const REASONS: Record<string, MessageKey> = {
  client_unknown: 'panel.connect.error.client',
  client_unreachable: 'panel.connect.error.unreachable',
  redirect_mismatch: 'panel.connect.error.redirect',
}
const failure = computed<MessageKey | Problem>(() => {
  const { code, details } = apiFailure(error.value)
  if (code !== 'invalid_input' && code !== 'not_found') return describeFailure(error.value)
  return REASONS[String(details?.reason)] ?? 'panel.connect.error.request'
})

const leave = (address: string) => navigateTo(address, { external: true })

const allow = () => act(async () => {
  const { redirectTo } = await $fetch<{ redirectTo: string }>('/api/panel/connect', {
    method: 'POST', body: { request: route.query, scopes: chosen.value },
  })
  await leave(redirectTo)
})
</script>

<template>
  <div class="stack">
    <h1>{{ t('panel.connect.title') }}</h1>
    <template v-if="!data">
      <FormError :message="failure" />
      <p>{{ t('panel.connect.error.hint') }}</p>
    </template>
    <form
      v-else
      class="stack"
      @submit.prevent="allow"
    >
      <p>{{ t('panel.connect.asks', { app: data.client.name }) }}</p>
      <dl>
        <div>
          <dt>{{ t('panel.connect.app') }}</dt>
          <dd>
            <bdi>{{ data.client.name }}</bdi>
            <small>{{ data.client.host ? t('panel.connect.vouched', { host: data.client.host }) : t('panel.connect.unverified') }}</small>
          </dd>
        </div>
        <div>
          <dt>{{ t('panel.connect.returnsTo') }}</dt>
          <dd>
            <bdi dir="ltr"><strong>{{ data.redirect.host }}</strong></bdi>
            <small><bdi dir="ltr">{{ data.redirect.address }}</bdi></small>
          </dd>
        </div>
        <div v-if="staff">
          <dt>{{ t('panel.connect.as') }}</dt>
          <dd>{{ t('panel.signedIn', { name: staff.name, role: t(`panel.role.${staff.role}`) }) }}</dd>
        </div>
      </dl>
      <p class="warning">
        {{ t(data.redirect.local ? 'panel.connect.warning.local' : 'panel.connect.warning.remote') }}
      </p>
      <PanelScopeChoices
        v-model="chosen"
        :scopes="data.scopes"
      />
      <p>{{ t('panel.connect.approvals') }}</p>
      <FormError :message="problem" />
      <div class="actions">
        <button
          class="button"
          :disabled="busy"
        >
          {{ t('panel.connect.allow') }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          :disabled="busy"
          @click="leave(data.denyUrl)"
        >
          {{ t('panel.connect.deny') }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
dl { display: grid; gap: var(--space); }
dt { color: var(--color-text-muted); }
dd { margin: 0; overflow-wrap: anywhere; }
small { display: block; color: var(--color-text-muted); }
.warning { padding: var(--space); border-radius: var(--radius); background: var(--color-danger-soft); color: var(--color-on-danger-soft); }
.actions { display: flex; flex-wrap: wrap; gap: var(--space); }
</style>
