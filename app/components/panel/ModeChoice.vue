<script setup lang="ts">
const { t } = useLanguage()
const { mode, modes } = useDisplayMode()
</script>

<template>
  <label class="field">
    <small>{{ t('shop.mode') }}</small>
    <select v-model="mode">
      <option
        v-for="value in modes"
        :key="value"
        :value="value"
      >{{ t(`shop.mode.${value}`) }}</option>
    </select>
  </label>
</template>
