<script setup lang="ts">
/** Shows what `useConfirm()` asks. Once in the layout. */
const { t } = useLanguage()
const { asked, answer } = useConfirm()
// Kept while closing, so the text does not vanish before the window does.
const open = computed({ get: () => asked.value !== null, set: value => void (value || answer(false)) })
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="asked ? t(asked.title.key, asked.title.values) : ''"
  >
    <template v-if="asked">
      <p
        v-for="(line, index) in asked.lines"
        :key="index"
      >
        {{ t(line.key, line.values) }}
      </p>
      <div class="row">
        <button
          class="button"
          :class="{ 'button-danger': asked.danger }"
          type="button"
          @click="answer(true)"
        >
          {{ t(asked.confirm) }}
        </button>
        <button
          class="button button-quiet"
          type="button"
          autofocus
          @click="answer(false)"
        >
          {{ t(asked.cancel ?? 'panel.cancel') }}
        </button>
      </div>
    </template>
  </PanelDialog>
</template>
