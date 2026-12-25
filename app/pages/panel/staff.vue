<script setup lang="ts">
import type { Role } from '#shared/permissions'
import { newPassword } from '~/utils/password'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
const me = useStaff()
const { confirm } = useConfirm()
const { done, failed } = useToast()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.staff.title') })

const { data: people, error, refresh } = await useAsyncData('panel-staff', () => operation('staff.list', {}), { deep: false })
type Person = NonNullable<typeof people.value>[number]
const ROLES = ['owner', 'manager', 'editor'] as const

/** `new`, or somebody who is being changed. */
const editing = shallowRef<Person | 'new' | null>(null)
const form = reactive({ name: '', email: '', role: 'editor' as string })
const fields = ref<Record<string, Problem>>({})
const isOpen = computed({ get: () => editing.value !== null, set: value => void (value || (editing.value = null)) })
const isSelf = computed(() => editing.value !== 'new' && editing.value?.id === me.value?.id)
function edit(person: Person | 'new') {
  Object.assign(form, person === 'new' ? { name: '', email: '', role: 'editor' } : { name: person.name, email: person.email, role: person.role })
  fields.value = {}
  problem.value = null
  password = newPassword()
  operation.forget()
  editing.value = person
}

/** What the new person needs to sign in. There is no email from the shop, so the owner passes it on. Shown once. */
const access = ref<{ name: string, text: string } | null>(null)
const showAccess = (name: string, email: string, password: string) => void (access.value = {
  name,
  text: `${window.location.origin}/panel\n${t('panel.field.email')}: ${email}\n${t('panel.field.password')}: ${password}`,
})
const copied = ref(false)
const copy = async () => void (copied.value = await copyText(access.value!.text))
watch(access, () => copied.value = false)

/** For the account that is being added or reset. It stays the same for another attempt. */
let password = ''
let resetting: { staff: string, password: string } | null = null

const save = () => act(async () => {
  const target = editing.value
  if (!target) return
  const role = form.role as Role
  fields.value = {
    ...form.name.trim() ? {} : { name: { key: 'errors.issue.required' } },
    ...form.email.trim() ? {} : { email: { key: 'errors.issue.required' } },
  }
  if (Object.keys(fields.value).length) return showFirstProblem()
  try {
    if (target === 'new') {
      const { name, email } = await operation('staff.create', { name: form.name, email: form.email.trim(), role, password })
      showAccess(name, email, password)
    }
    else {
      // Only what was changed here: this list may be old, and must not bring back a role that somebody else took away.
      const next = { name: form.name.trim(), email: form.email.trim(), role }
      const changes = Object.fromEntries((['name', 'email', 'role'] as const).filter(key => next[key] !== target[key]).map(key => [key, next[key]]))
      if (Object.keys(changes).length) await operation('staff.update', { staff: target.id, ...changes })
      if (isSelf.value) me.value = { ...me.value!, name: form.name.trim() }
      done('panel.staff.saved', { name: form.name })
    }
    editing.value = null
    await refresh()
  }
  catch (failure) {
    fields.value = apiFailure(failure).details?.reason === 'email_taken' ? { email: describeFailure(failure) } : fieldProblems(failure)
    if (fields.value.email) fields.value.email.key = fields.value.email.key === 'errors.issue.bad_format' ? 'errors.reason.bad_email' : fields.value.email.key
    if (!Object.keys(fields.value).length) throw failure
  }
})

async function resetPassword(person: Person) {
  if (!await confirm({
    title: { key: 'panel.staff.reset.title', values: { name: person.name } },
    lines: [{ key: 'panel.staff.reset.text' }],
    confirm: 'panel.staff.reset',
  })) return
  // The same one after a lost answer: it may be in use already.
  if (resetting?.staff !== person.id) resetting = { staff: person.id, password: newPassword() }
  try {
    await operation('staff.reset-password', resetting)
    showAccess(person.name, person.email, resetting.password)
    resetting = null
  }
  catch (failure) {
    failed(failure)
  }
}

async function setDisabled(person: Person, disabled: boolean) {
  if (disabled && !await confirm({
    title: { key: 'panel.staff.disable.title', values: { name: person.name } },
    lines: [{ key: 'panel.staff.disable.text' }, { key: 'panel.staff.disable.alerts' }],
    confirm: 'panel.staff.disable',
    danger: true,
  })) return
  try {
    await operation('staff.set-disabled', { staff: person.id, disabled })
    done(disabled ? 'panel.staff.disabled' : 'panel.staff.enabled', { name: person.name })
  }
  catch (failure) {
    failed(failure)
  }
  await refresh()
}
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.staff.title')"
      :text="t('panel.staff.intro')"
    >
      <button
        class="button"
        type="button"
        @click="edit('new')"
      >
        <PanelIcon name="plus" />{{ t('panel.staff.new') }}
      </button>
    </PanelHeader>

    <section
      v-if="access"
      class="card note-good"
      role="status"
    >
      <h2>{{ t('panel.staff.access', { name: access.name }) }}</h2>
      <p>{{ t('panel.staff.access.text') }}</p>
      <pre
        dir="auto"
        class="access"
      >{{ access.text }}</pre>
      <div class="row">
        <button
          class="button"
          type="button"
          @click="copy"
        >
          {{ t(copied ? 'panel.copied' : 'panel.copy') }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          @click="access = null"
        >
          {{ t('panel.staff.access.done') }}
        </button>
      </div>
    </section>

    <PanelFailed
      v-if="error || !people"
      :error="error"
      @retry="refresh()"
    />
    <ul
      v-else
      class="list card"
    >
      <li
        v-for="person in people"
        :key="person.id"
        class="person"
      >
        <span class="item-text">
          <strong><bdi>{{ person.name }}</bdi></strong>
          {{ ' ' }}<span class="badge">{{ t(`panel.role.${person.role}`) }}</span>
          {{ ' ' }}<span
            v-if="person.disabled"
            class="badge badge-bad"
          >{{ t('panel.staff.isDisabled') }}</span>
          <span
            v-if="person.id === me?.id"
            class="badge badge-brand"
          >{{ t('panel.staff.you') }}</span>
          <small><bdi>{{ person.email }}</bdi></small>
        </span>
        <span class="row">
          <button
            class="button button-quiet"
            type="button"
            :aria-label="t('panel.staff.edit.name', { name: person.name })"
            @click="edit(person)"
          >
            {{ t('panel.edit') }}
          </button>
          <template v-if="person.id !== me?.id">
            <button
              class="button button-quiet"
              type="button"
              :aria-label="t('panel.staff.reset.title', { name: person.name })"
              @click="resetPassword(person)"
            >
              {{ t('panel.staff.reset') }}
            </button>
            <button
              class="button button-quiet"
              type="button"
              :aria-label="t(person.disabled ? 'panel.staff.enable.name' : 'panel.staff.disable.title', { name: person.name })"
              @click="setDisabled(person, !person.disabled)"
            >
              {{ t(person.disabled ? 'panel.staff.enable' : 'panel.staff.disable') }}
            </button>
          </template>
        </span>
      </li>
    </ul>

    <PanelDialog
      v-model="isOpen"
      :title="editing === 'new' ? t('panel.staff.new') : t('panel.staff.edit.name', { name: editing?.name ?? '' })"
    >
      <form
        class="stack"
        novalidate
        @submit.prevent="save"
      >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.field.name')"
          :problem="fields.name"
        >
          <input
            v-bind="field"
            v-model="form.name"
            maxlength="100"
            autocomplete="off"
          >
        </PanelField>
        <PanelField
          v-slot="{ field }"
          :label="t('panel.field.email')"
          :hint="t('panel.staff.email.hint')"
          :problem="fields.email"
        >
          <input
            v-bind="field"
            v-model="form.email"
            type="email"
            dir="ltr"
            maxlength="200"
            autocomplete="off"
          >
        </PanelField>
        <p
          v-if="isSelf"
          class="muted"
        >
          {{ t('errors.reason.own_account') }}
        </p>
        <template v-else>
          <PanelChoice
            v-model="form.role"
            :label="t('panel.staff.role')"
            :options="ROLES.map(value => ({ value, label: t(`panel.role.${value}`) }))"
          />
          <p class="muted">
            {{ t(`panel.role.${form.role as Role}.text`) }}
          </p>
        </template>
        <FormError :message="problem" />
        <button
          class="button"
          :disabled="busy"
        >
          {{ t(editing === 'new' ? 'panel.staff.create' : 'panel.save') }}
        </button>
      </form>
    </PanelDialog>
  </div>
</template>

<style scoped>
.person { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; padding-block: 0.75rem; }
.panel .person .item-text { flex: 1 1 14rem; }
.access { margin: 0; padding: 0.75rem; border-radius: 10px; background: var(--color-surface); color: var(--color-text); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
