import type { Language } from './languages'

/** Addresses of the storefront's pages. Slugs can hold letters of any script, so they are encoded here. */
export const homePath = (language: Language) => `/${language}`
export const productsPath = (language: Language) => `/${language}/products`
export const searchPath = (language: Language) => `/${language}/search`
export const categoryPath = (language: Language, slug: string) => `/${language}/category/${encodeURIComponent(slug)}`
export const contentPath = (language: Language, slug: string) => `/${language}/page/${encodeURIComponent(slug)}`
export const productPath = (language: Language, slug: string) => `/${language}/product/${encodeURIComponent(slug)}`
export const basketPath = (language: Language) => `/${language}/basket`
export const checkoutPath = (language: Language) => `/${language}/checkout`
/** Where a customer looks an order up by its number and phone. */
export const findOrderPath = (language: Language) => `/${language}/order`
/** Carries the key of an order to the API, so that it is in no address there. */
export const ORDER_KEY_HEADER = 'x-hojreh-order-key'
/**
 * Whoever has this address can see the order. The server takes the key out of it before anything can log it
 * (`server/plugins/order-links.ts`). A proxy in front logs whole addresses unless it is told not to.
 */
export const orderPath = (language: Language, number: string, key: string) => `/${language}/order/${number}?key=${key}`
