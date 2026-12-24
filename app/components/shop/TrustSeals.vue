<script setup lang="ts">
/**
 * Seals of others, such as eNAMAD's. Its server looks at the referrer to see that the shop is the one it knows, so the
 * link and the image send the address of the shop, and the link must not be `noreferrer`. Nothing else of theirs runs here.
 */
defineProps<{ seals: { name: string, link: string, image: string | null }[] }>()
</script>

<template>
  <ul class="seals plain-list">
    <li
      v-for="seal in seals"
      :key="seal.link"
    >
      <a
        referrerpolicy="origin"
        target="_blank"
        rel="noopener"
        :href="seal.link"
      >
        <!-- The policy stands before the address: the request starts with the address. -->
        <img
          v-if="seal.image"
          referrerpolicy="origin"
          loading="lazy"
          decoding="async"
          width="96"
          height="96"
          :alt="seal.name"
          :src="seal.image"
        >
        <template v-else>{{ seal.name }}</template>
      </a>
    </li>
  </ul>
</template>

<style scoped>
.seals { display: flex; flex-wrap: wrap; gap: 0.75rem; }
/* Seals are drawn for light paper, in dark mode too. */
a { display: grid; place-items: center; inline-size: 7rem; block-size: 7rem; padding: 0.5rem; overflow: hidden; border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-day); color: var(--color-on-day); font-size: 0.8rem; line-height: 1.6; text-align: center; text-decoration: none; overflow-wrap: anywhere; }
img { inline-size: 6rem; block-size: 6rem; object-fit: contain; font-size: 0.75rem; }
</style>
