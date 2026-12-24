<script setup lang="ts">
import type { Problem } from '~/utils/failure'

definePageMeta({
  layout: 'panel',
  middleware: async () => {
    const { open } = await $fetch('/api/setup')
    if (!open) return navigateTo('/panel/login')
  },
})

const { t } = useLanguage()
const form = reactive({ token: '', name: '', email: '', password: '' })
const isShown = ref(false)
const { busy, problem, act } = useAction()
const fields = ref<Record<string, Problem>>({})

useHead({ title: () => t('panel.setup.title') })

const submit = () => act(async () => {
  fields.value = {
    ...Object.fromEntries((['token', 'name', 'email'] as const).filter(name => !form[name].trim()).map(name => [name, { key: 'errors.issue.required' as const }])),
    ...form.password.length >= 12 ? {} : { password: { key: 'errors.fault.too_short', values: { limit: 12 } } },
  }
  if (Object.keys(fields.value).length) return showFirstProblem()
  try {
    await $fetch('/api/setup', { method: 'POST', body: form })
  }
  catch (error) {
    fields.value = fieldProblems(error)
    if (fields.value.email) fields.value.email = { key: 'errors.reason.bad_email' }
    // The general text speaks of signing in, but here only the token can be wrong.
    if (apiFailure(error).code === 'unauthenticated') fields.value = { token: { key: 'panel.setup.token.wrong' } }
    if (!Object.keys(fields.value).length) throw error
    return showFirstProblem()
  }
  await navigateTo('/panel')
})
</script>

<template>
  <form
    class="stack"
    method="post"
    novalidate
    @submit.prevent="submit"
  >
    <h1>{{ t('panel.setup.title') }}</h1>
    <p>{{ t('panel.setup.intro') }}</p>
    <PanelField
      v-slot="{ field }"
      :label="t('panel.setup.token')"
      :hint="t('panel.setup.token.hint')"
      :problem="fields.token"
    >
      <input
        v-bind="field"
        v-model.trim="form.token"
        name="token"
        autocomplete="off"
        dir="ltr"
      >
    </PanelField>
    <PanelField
      v-slot="{ field }"
      :label="t('panel.field.name')"
      :problem="fields.name"
    >
      <input
        v-bind="field"
        v-model="form.name"
        name="name"
        autocomplete="name"
        maxlength="100"
      >
    </PanelField>
    <PanelField
      v-slot="{ field }"
      :label="t('panel.field.email')"
      :hint="t('panel.setup.email.hint')"
      :problem="fields.email"
    >
      <input
        v-bind="field"
        v-model="form.email"
        name="email"
        type="email"
        autocomplete="username"
        dir="ltr"
      >
    </PanelField>
    <PanelField
      v-slot="{ field }"
      :label="t('panel.field.password')"
      :hint="t('panel.field.password.hint')"
      :problem="fields.password"
    >
      <input
        v-bind="field"
        v-model="form.password"
        name="password"
        :type="isShown ? 'text' : 'password'"
        autocomplete="new-password"
        maxlength="200"
        dir="ltr"
      >
    </PanelField>
    <PanelToggle
      v-model="isShown"
      :label="t('panel.account.password.show')"
    />
    <FormError :message="problem" />
    <button
      class="button"
      :disabled="busy"
    >
      {{ t('panel.setup.submit') }}
    </button>
  </form>
</template>
