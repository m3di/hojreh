<script setup lang="ts">
// Catches unknown addresses under a language, so the error page can answer in that language.
// Not fatal on the server, which would log it with its stack (see `showFailure`).
throw createError({ statusCode: 404, statusMessage: 'Not found', fatal: import.meta.client })
</script>

<template>
  <div />
</template>
