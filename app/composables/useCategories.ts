import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from './useOperation'

export type CategoryBranch = Serialized<OperationOutput<'catalog.list-categories'>>['categories'][number]

export interface FlatCategory extends Omit<CategoryBranch, 'children'> {
  /** 1 at the top. */
  depth: number
  /** How many levels it takes with everything below it. */
  height: number
  parent: string | null
  /** From the top down to itself. */
  path: string[]
  index: number
  siblings: number
}

export function flattenCategories(branches: CategoryBranch[], parent: FlatCategory | null = null): FlatCategory[] {
  return branches.flatMap(({ children, ...rest }, index) => {
    const self: FlatCategory = {
      ...rest, depth: (parent?.depth ?? 0) + 1, height: heightOf(children) + 1, parent: parent?.ref ?? null,
      path: [...parent?.path ?? [], rest.ref], index, siblings: branches.length,
    }
    return [self, ...flattenCategories(children, self)]
  })
}
const heightOf = (branches: CategoryBranch[]): number => Math.max(0, ...branches.map(item => heightOf(item.children) + 1))

/** The category tree, loaded once for a page and shared by everything on it. */
export function useCategories() {
  const operation = useOperation()
  const { data, error, refresh } = useAsyncData('panel-categories', () => operation('catalog.list-categories', {}))
  return { tree: data, error, refresh, flat: computed(() => flattenCategories(data.value?.categories ?? [])) }
}
