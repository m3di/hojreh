<script setup lang="ts">
definePageMeta({ layout: 'panel' })

const { t } = useLanguage()
const route = useRoute()
const form = reactive({ email: '', password: '' })
const { busy, problem, act } = useAction()

useHead({ title: () => t('panel.login.title') })

const submit = () => act(async () => {
  await $fetch('/api/auth/login', { method: 'POST', body: form })
  // Only a page of the panel: anything else could send a person who just signed in to another site.
  const next = route.query.next
  await navigateTo(typeof next === 'string' && /^\/panel(?:[/?]|$)/.test(next) ? next : '/panel')
})
</script>

<template>
  <form
    class="stack"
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
