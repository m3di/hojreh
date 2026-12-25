import type { DeliveryPrice } from '#shared/delivery'

/** What a visitor pays for the delivery, in words when it is free or when the carrier collects it. */
export function useDeliveryText() {
  const { t, money } = useLanguage()
  return (price: DeliveryPrice) => price.collect ? t('shop.basket.delivery.collect') : price.amount ? money(price) : t('shop.basket.delivery.free')
}
