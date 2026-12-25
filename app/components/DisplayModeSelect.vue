<script setup lang="ts">
const { t } = useLanguage()
const { mode, modes, canChoose } = useDisplayMode()
</script>

<template>
  <label
    v-if="canChoose"
    class="field"
  >
    <span>{{ t('shop.mode') }}</span>
    <select v-model="mode">
      <option
        v-for="value in modes"
        :key="value"
        :value="value"
      >{{ t(`shop.mode.${value}`) }}</option>
    </select>
  </label>
</template>
