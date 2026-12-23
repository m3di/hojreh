<script setup lang="ts">
import type { MessageKey } from '~/utils/messages'

definePageMeta({ layout: 'panel' })

const { t } = useLanguage()
const form = reactive({ email: '', password: '' })
const busy = ref(false)
const problem = ref<MessageKey | null>(null)

useHead({ title: () => t('panel.login.title') })

async function submit() {
  busy.value = true
  problem.value = null
  try {
    await $fetch('/api/auth/login', { method: 'POST', body: form })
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
    <h1>{{ t('panel.login.title') }}</h1>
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
      <span>{{ t('panel.field.password') }}</span>
      <input
        v-model="form.password"
        name="password"
        type="password"
        autocomplete="current-password"
        dir="ltr"
        required
      >
    </label>
    <FormError :message="problem" />
    <button
      class="button"
      :disabled="busy"
    >
      {{ t('panel.login.submit') }}
    </button>
  </form>
</template>
