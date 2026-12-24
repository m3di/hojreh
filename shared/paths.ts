import type { Language } from './languages'

/** Addresses of the storefront's pages. Slugs can hold letters of any script, so they are encoded here. */
export const homePath = (language: Language) => `/${language}`
export const productsPath = (language: Language) => `/${language}/products`
export const searchPath = (language: Language) => `/${language}/search`
export const categoryPath = (language: Language, slug: string) => `/${language}/category/${encodeURIComponent(slug)}`
export const contentPath = (language: Language, slug: string) => `/${language}/page/${encodeURIComponent(slug)}`
export const productPath = (language: Language, slug: string) => `/${language}/product/${encodeURIComponent(slug)}`
