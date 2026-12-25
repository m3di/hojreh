/** Each permission with the roles that have it besides the owner, who has them all. */
export type PermissionList = Record<`${string}.${string}`, readonly ('manager' | 'editor')[]>
