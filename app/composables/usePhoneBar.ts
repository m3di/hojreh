/** Whether phones have the bar at the bottom here. Not in the checkout, where it would cover the fields somebody fills in. */
export function usePhoneBar() {
  const shop = useShop()
  const route = useRoute()
  return computed(() => shop.value.variants.mobileBar === 'tabs' && route.name !== 'lang-checkout')
}
