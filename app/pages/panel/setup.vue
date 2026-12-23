<script setup lang="ts">
import type { MessageKey } from '~/utils/messages'

definePageMeta({
  layout: 'panel',
  middleware: async () => {
    const { open } = await $fetch('/api/setup')
    if (!open) return navigateTo('/panel/login')
  },
})

const { t } = useLanguage()
const form = reactive({ token: '', name: '', email: '', password: '' })
const busy = ref(false)
const problem = ref<MessageKey | null>(null)

useHead({ title: () => t('panel.setup.title') })

async function submit() {
  busy.value = true
  problem.value = null
  try {
    await $fetch('/api/setup', { method: 'POST', body: form })
    await navigateTo('/panel')
  }
  catch (error) {
    problem.value = failureMessage(error)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <form
    method="post"
    @submit.prevent="submit"
  >
    <h1>{{ t('panel.setup.title') }}</h1>
    <p>{{ t('panel.setup.intro') }}</p>
    <label class="field">
      <span>{{ t('panel.setup.token') }}</span>
      <input
        v-model.trim="form.token"
        name="token"
        autocomplete="off"
        dir="ltr"
        required
      >
    </label>
    <label class="field">
      <span>{{ t('panel.field.name') }}</span>
      <input
        v-model="form.name"
        name="name"
        autocomplete="name"
        maxlength="100"
        required
      >
    </label>
    <label class="field">
      <span>{{ t('panel.field.email') }}</span>
      <input
        v-model="form.email"
        name="email"
        type="email"
        autocomplete="username"
        dir="ltr"
        required
      >
    </label>
    <label class="field">
      <span>{{ t('panel.field.password') }} ({{ t('panel.field.password.hint') }})</span>
      <input
        v-model="form.password"
        name="password"
        type="password"
        autocomplete="new-password"
        minlength="12"
        maxlength="200"
        dir="ltr"
        required
      >
    </label>
    <FormError :message="problem" />
    <button
      class="button"
      :disabled="busy"
    >
      {{ t('panel.setup.submit') }}
    </button>
  </form>
</template>
