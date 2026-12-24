import { categoryTiles } from '../category-tiles/schema'
import { productRow } from '../product-row/schema'
import { productSpotlight } from '../product-spotlight/schema'

/** Sections that show products or categories. */
export const catalogSections = [categoryTiles, productRow, productSpotlight] as const
