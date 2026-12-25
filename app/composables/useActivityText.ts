/** Names for what happened in the shop and what it happened to, instead of the names that operations have in code. */
export function useActivityText() {
  const { t } = useLanguage()

  const operationName = (name: string, fallback = name) => {
    const key = `panel.operation.${name}`
    return hasMessage(key) ? t(key) : fallback
  }

  /** `P-12` and other references are short names that agents use too, so they stay. */
  function targetName(target: string): string {
    const exact = `panel.target.${target}`
    if (hasMessage(exact)) return t(exact)
    if (/^T-\d+\/published$/.test(target)) return t('panel.target.page.published', { reference: target.split('/')[0]! })
    const kind = `panel.target.${target.split('/')[0]}`
    if (!target.includes('/') || !hasMessage(kind)) return target
    // Accounts have a long id that says nothing to a person.
    return target.startsWith('staff/') ? t(kind) : `${t(kind)} ${target.slice(target.indexOf('/') + 1)}`
  }

  function targetLink(target: string): string | null {
    if (/^P-\d+$/.test(target)) return `/panel/products/${target}`
    if (/^C-\d+$/.test(target)) return `/panel/categories/${target}`
    if (/^O-[0-9A-Z]{8}$/.test(target)) return `/panel/orders/${target}`
    if (/^D-\d+$/.test(target)) return `/panel/discounts/${target}`
    if (target === 'selling') return '/panel/selling'
    if (target.startsWith('unknown-payment/')) return '/panel/unknown-payments'
    if (/^M-\d+$/.test(target)) return `/panel/media?item=${target}`
    if (/^T-\d+/.test(target)) return `/panel/pages/${target.split('/')[0]}`
    if (target === 'alerts' || target.startsWith('alerts/') || target.startsWith('driver/messaging/')) return '/panel/alerts'
    if (target.startsWith('theme/')) return '/panel/theme'
    return target === 'settings' ? '/panel/settings' : null
  }
  /** Who did it, from the label that is stored with every change: a name, `name via app`, or `system: reason`. */
  function actorName(label: string): string {
    if (label === 'visitor') return t('panel.actor.visitor')
    if (label.startsWith('system: ')) return t('panel.actor.system')
    const [, name, app] = /^(.+?) via (.+)$/.exec(label) ?? []
    return name && app ? t('panel.actor.via', { name, app }) : label
  }
  return { actorName, operationName, targetName, targetLink }
}
