import type { Permission, Role } from '#shared/permissions'

export interface StaffSession {
  id: string
  name: string
  role: Role
  permissions: Permission[]
}

/** The signed-in staff member, filled by the `staff` route middleware. */
export const useStaff = () => useState<StaffSession | null>('staff', () => null)

/** Hides what a person may not do. The server checks again: this is only for the interface. */
export function useCan() {
  const staff = useStaff()
  return (permission: Permission) => staff.value?.permissions.includes(permission) ?? false
}
