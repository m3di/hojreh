import { isChosenName } from '#shared/chosen-names'
import { localizeDigits } from '#shared/digits'
import { LANGUAGES, isLanguage } from '#shared/languages'
import { humanize } from '~/forms/fields'
import type { Field } from '~/forms/fields'

/**
 * What fields and their choices are called. A text for the exact place wins (`panel.field.section.hero.heading`), then
 * one for the name (`panel.field.heading`), so most new options have a text already. Without either, the name itself is shown.
 */
export function useFieldText() {
  const { t, language } = useLanguage()
  // The names of message files do not change, but the language does.
  const find = (...keys: string[]) => {
    void language.value
    const key = keys.find(hasMessage)
    return key && hasMessage(key) ? t(key) : null
  }

  const label = (field: Pick<Field, 'key' | 'path'>, scope: string) =>
    find(`panel.field.${scope}.${field.path}`, `panel.field.${field.key}`) ?? humanize(field.key)

  /** Descriptions are written for agents, so they only help out with fields that nobody wrote a text for, such as a driver's. */
  const hint = (field: Pick<Field, 'key' | 'path' | 'description'>, scope: string) =>
    find(`panel.hint.${scope}.${field.path}`, `panel.hint.${field.key}`)
    ?? (language.value === 'en' && !find(`panel.field.${scope}.${field.path}`, `panel.field.${field.key}`) ? field.description ?? null : null)

  const option = (key: string, value: string) => find(`panel.option.${key}.${value}`, `panel.option.${value}`) ?? humanize(value)

  /** The words for a value of a stored field, only where they were written for this very field. */
  const known = (key: string, value: string) => find(`panel.option.${key}.${value}`)

  const section = (type: string) => find(`panel.section.${type}`) ?? humanize(type)
  const sectionText = (type: string, description?: string) => find(`panel.section.${type}.text`) ?? (language.value === 'en' ? description ?? '' : '')

  /** A path in a change, such as `title.fa` or `variants.header.height`, in words. Names nobody wrote a text for stay as they are. */
  function pathLabel(path: string): string {
    return path.split('.').map((part, index, parts) => {
      // Somebody chose this name, such as an option of a product. It may be the same as one of ours, and mean something else.
      if (isChosenName(parts.slice(0, index + 1))) return `“${part}”`
      if (isLanguage(part)) return LANGUAGES[part].name
      // `hero-1` is a section: its kind has a name, and the number tells it from others.
      const [, type, number] = /^([a-z][a-z-]*)-(\d+)$/.exec(part) ?? []
      const name = type && find(`panel.section.${type}`)
      return name ? `${name} ${localizeDigits(number!, language.value)}` : find(`panel.field.${part}`) ?? part
    }).join(' › ')
  }

  return { label, hint, option, section, sectionText, pathLabel, known }
}
