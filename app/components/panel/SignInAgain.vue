<script setup lang="ts">
/** Asks for the password over the page when the session ended, so what was typed is still there afterwards. */
const { t } = useLanguage()
const signedOut = useSignedOut()
const staff = useStaff()
const form = reactive({ email: '', password: '' })
const { busy, problem, act } = useAction()
const { done } = useToast()

const signIn = () => act(async () => {
  await $fetch('/api/auth/login', { method: 'POST', body: form })
  const { staff: person } = await $fetch('/api/auth/session')
  // Somebody else at the same screen starts afresh: the page may show what they must not see.
  if (person?.id !== staff.value?.id) return reloadNuxtApp({ path: '/panel', force: true })
  staff.value = person
  signedOut.value = false
  form.password = ''
  done('panel.again.done')
})
</script>

<template>
  <PanelDialog
    v-if="staff"
    v-model="signedOut"
    :title="t('panel.again.title')"
  >
    <form
      class="stack"
      @submit.prevent="signIn"
    >
      <p>{{ t('panel.again.text') }}</p>
      <PanelField
        v-slot="{ field }"
        :label="t('panel.field.email')"
      >
        <input
          v-bind="field"
          v-model="form.email"
          type="email"
          autocomplete="username"
          dir="ltr"
          required
        >
      </PanelField>
      <PanelField
        v-slot="{ field }"
        :label="t('panel.field.password')"
      >
        <input
          v-bind="field"
          v-model="form.password"
          type="password"
          autocomplete="current-password"
          dir="ltr"
          required
        >
      </PanelField>
      <FormError :message="problem" />
      <button
        class="button"
        :disabled="busy"
      >
        {{ t('panel.login.submit') }}
      </button>
    </form>
  </PanelDialog>
</template>
