import type { Permission } from '#shared/permissions'
import type { IconName } from '~/components/panel/Icon.vue'
import type { MessageKey } from '~/utils/messages'

/** A link in the panel's menu, shown only to staff with the permission. */
export interface PanelLink {
  to: `/panel${string}`
  label: MessageKey
  permission: Permission
  icon: IconName
}
