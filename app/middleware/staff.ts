import type { StaffSession } from '~/composables/useStaff'

/** For every panel page except sign-in and setup: `definePageMeta({ layout: 'panel', middleware: 'staff' })`. */
export default defineNuxtRouteMiddleware(async (to) => {
  const staff = useStaff()
  if (import.meta.client && staff.value) return
  const request = useRequestFetch()
  const session = await request<{ staff: StaffSession | null }>('/api/auth/session')
  staff.value = session.staff
  if (staff.value) return
  const { open } = await request<{ open: boolean }>('/api/setup')
  if (open) return navigateTo('/panel/setup')
  return navigateTo({ path: '/panel/login', query: to.path === '/panel' ? {} : { next: to.fullPath } })
})
