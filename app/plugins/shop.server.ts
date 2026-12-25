/** Hands what `server/plugins/shop.ts` read to the app. The CSS stays out of the page's data. */
export default defineNuxtPlugin(() => {
  const loaded = useRequestEvent()?.context.shop
  if (!loaded) return
  useShop().value = loaded.data
  useOrigin().value = loaded.origin
  useHead({ style: [{ key: 'theme', innerHTML: loaded.css }] })
})
