import { ROLE_PERMISSIONS } from '../../../shared/permissions'
import { currentStaff, defineApi } from '../../http'

/** Who is signed in. `staff` is null for a visitor, which is not an error. */
export default defineApi(async (event) => {
  const staff = await currentStaff(event)
  return {
    staff: staff && { id: staff.staffId, name: staff.name, role: staff.role, permissions: [...ROLE_PERMISSIONS[staff.role]] },
  }
})
