<script setup lang="ts">
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const operation = useOperation()
const me = useStaff()
const { done } = useToast()
useHead({ title: () => t('panel.account.title') })

const { data: account, error, refresh } = await useAsyncData('panel-account', () => operation('account.get', {}), { deep: false })
const others = computed(() => account.value?.sessions.filter(session => !session.current) ?? [])

const name = ref(account.value?.name ?? '')
const naming = useAction()
const saveName = () => naming.act(async () => {
  const saved = await operation('account.update', { name: name.value })
  if (me.value) me.value = { ...me.value, name: saved.name }
  await refresh()
  done('panel.account.name.saved')
})

const passwords = reactive({ current: '', next: '' })
const endAgents = ref(true)
const fields = ref<Record<string, Problem>>({})
const isShown = ref(false)
const changing = useAction()
const changePassword = () => changing.act(async () => {
  fields.value = {
    ...passwords.current ? {} : { current: { key: 'errors.issue.required' } },
    ...passwords.next.length >= 12 ? {} : { next: { key: 'errors.fault.too_short', values: { limit: 12 } } },
  }
  if (Object.keys(fields.value).length) return showFirstProblem()
  try {
    const { sessionsEnded, connectionsEnded } = await operation('account.change-password', { ...passwords, endAgents: endAgents.value })
    Object.assign(passwords, { current: '', next: '' })
    endAgents.value = true
    await refresh()
    done(connectionsEnded ? 'panel.account.password.saved.agents' : sessionsEnded ? 'panel.account.password.saved.others' : 'panel.account.password.saved', { count: connectionsEnded || sessionsEnded })
  }
  catch (failure) {
    if (apiFailure(failure).details?.reason !== 'wrong_password') throw failure
    fields.value = { current: describeFailure(failure) }
    await showFirstProblem()
  }
})

const ending = useAction()
const signOutOthers = () => ending.act(async () => {
  const { sessionsEnded } = await operation('account.sign-out-others', {})
  await refresh()
  done('panel.account.sessions.ended', { count: sessionsEnded })
})
useUnsaved(() => passwords.next !== '')
</script>

<template>
  <PanelFailed
    v-if="error || !account"
    :error="error"
    @retry="refresh()"
  />
  <div
    v-else
    class="stack-wide"
  >
    <PanelHeader :title="t('panel.account.title')" />
    <section class="card">
      <p>
        <bdi>{{ account.email }}</bdi> · {{ t(`panel.role.${account.role}`) }}
      </p>
      <form
        class="stack"
        novalidate
        @submit.prevent="saveName"
      >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.field.name')"
          :hint="t('panel.account.name.hint')"
          :problem="naming.problem.value"
        >
          <input
            v-bind="field"
            v-model="name"
            autocomplete="name"
            maxlength="100"
          >
        </PanelField>
        <button
          class="button start"
          :disabled="naming.busy.value || !name.trim() || name.trim() === account.name"
        >
          {{ t('panel.save') }}
        </button>
      </form>
    </section>

    <section class="card">
      <h2>{{ t('panel.account.password') }}</h2>
      <form
        class="stack"
        novalidate
        @submit.prevent="changePassword"
      >
        <input
          class="visually-hidden"
          type="text"
          tabindex="-1"
          aria-hidden="true"
          autocomplete="username"
          :value="account.email"
          readonly
        >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.account.password.current')"
          :problem="fields.current"
        >
          <input
            v-bind="field"
            v-model="passwords.current"
            :type="isShown ? 'text' : 'password'"
            autocomplete="current-password"
            dir="ltr"
            maxlength="200"
          >
        </PanelField>
        <PanelField
          v-slot="{ field }"
          :label="t('panel.account.password.next')"
          :hint="t('panel.field.password.hint')"
          :problem="fields.next"
        >
          <input
            v-bind="field"
            v-model="passwords.next"
            :type="isShown ? 'text' : 'password'"
            autocomplete="new-password"
            dir="ltr"
            maxlength="200"
          >
        </PanelField>
        <PanelToggle
          v-model="isShown"
          :label="t('panel.account.password.show')"
        />
        <PanelToggle
          v-model="endAgents"
          :label="t('panel.account.password.agents')"
          :hint="t('panel.account.password.agents.hint')"
        />
        <p class="muted">
          {{ t('panel.account.password.text') }}
        </p>
        <FormError :message="changing.problem.value" />
        <button
          class="button start"
          :disabled="changing.busy.value"
        >
          {{ t('panel.account.password.submit') }}
        </button>
      </form>
    </section>

    <section class="card">
      <h2>{{ t('panel.account.sessions') }}</h2>
      <ul class="list">
        <li
          v-for="(session, index) in account.sessions"
          :key="index"
          class="session"
        >
          {{ t(session.current ? 'panel.account.sessions.this' : 'panel.account.sessions.other') }}
          <small class="muted">{{ t('panel.account.sessions.seen', { date: date(session.lastSeenAt, { time: true }), since: date(session.createdAt) }) }}</small>
        </li>
      </ul>
      <FormError :message="ending.problem.value" />
      <button
        v-if="others.length"
        class="button button-quiet start"
        type="button"
        :disabled="ending.busy.value"
        @click="signOutOthers"
      >
        {{ t('panel.account.sessions.end', { count: others.length }) }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.start { justify-self: start; }
.session { padding-block: 0.5rem; }
.session small { display: block; }
</style>
