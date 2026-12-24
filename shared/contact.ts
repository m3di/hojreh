import { normalizeDigits } from './digits'
import { COUNTRY_CODE, PROVINCES } from './regions'

/** Who receives an order, as it is stored. Checked the same way in the browser and on the server. */
export interface Contact {
  name: string
  /** International form, such as +989121234567. */
  phone: string
  /** ISO 3166 code. */
  country: string
  /** An id from `PROVINCES`, or free text for a country without a list. */
  province: string
  city: string
  address: string
  postalCode: string
  note: string
}

export type ContactField = keyof Contact

export const CONTACT_LENGTH: Record<ContactField, number> = {
  name: 80, phone: 30, country: 2, province: 80, city: 80, address: 400, postalCode: 20, note: 500,
}

/** Spaces, dashes and the invisible marks that come along when a number is copied from mixed text. */
const SEPARATORS = /[\s\-().\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g

/**
 * A phone number in international form, or null. Iranian mobile numbers may be written in any usual way:
 * ۰۹۱۲…, 912…, +98 912…, 0098912…. Numbers of other countries need their + or 00.
 */
export function normalizePhone(text: string): string | null {
  const plain = normalizeDigits(text).replace(SEPARATORS, '').replace(/^00/, '+')
  const iranian = /^(?:\+98|98(?=9\d{9}$)|0)?0?(9\d{9})$/.exec(plain)
  if (iranian) return `+98${iranian[1]}`
  if (plain.startsWith('+98')) return null
  return /^\+[1-9]\d{7,14}$/.test(plain) ? plain : null
}

/** The postal code in its stored form, or null when it cannot be right. Many countries have none, so empty is accepted there. */
export function normalizePostalCode(country: string, text: string): string | null {
  const plain = normalizeDigits(text).trim()
  if (country === 'IR') {
    const digits = plain.replace(SEPARATORS, '')
    return /^[1-9]\d{9}$/.test(digits) && !/^(\d)\1+$/.test(digits) ? digits : null
  }
  const code = plain.toUpperCase().replace(/\s+/g, ' ')
  return code === '' || /^[A-Z0-9][A-Z0-9 -]{1,11}$/.test(code) ? code : null
}

/** Digits stay as the customer typed them in an address: house numbers are only read by people. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Checks what a customer typed. `wrong` names the fields to correct. */
export function readContact(input: Partial<Record<ContactField, string>>): { contact: Contact, wrong: ContactField[] } {
  const wrong = new Set<ContactField>()
  for (const [field, most] of Object.entries(CONTACT_LENGTH) as [ContactField, number][]) {
    if ((input[field] ?? '').length > most) wrong.add(field)
  }
  const country = (input.country ?? '').trim().toUpperCase()
  if (!COUNTRY_CODE.test(country)) wrong.add('country')
  const province = line(input.province ?? '')
  const known = PROVINCES[country]
  if (known ? !known.some(item => item.id === province) : !province) wrong.add('province')
  const [name, city, address] = [line(input.name ?? ''), line(input.city ?? ''), line(input.address ?? '')]
  if (name.length < 2) wrong.add('name')
  if (city.length < 2) wrong.add('city')
  if (address.length < 5) wrong.add('address')
  const phone = normalizePhone(input.phone ?? '')
  if (phone === null) wrong.add('phone')
  const postalCode = normalizePostalCode(country, input.postalCode ?? '')
  if (postalCode === null) wrong.add('postalCode')
  return {
    contact: { name, phone: phone ?? '', country, province, city, address, postalCode: postalCode ?? '', note: (input.note ?? '').trim() },
    wrong: [...wrong],
  }
}

/** Enough of a number for its owner to recognize it, and not enough for anybody else. */
export function maskPhone(phone: string): string {
  const local = phone.startsWith('+98') ? `0${phone.slice(3)}` : phone
  return `${local.slice(0, 4)}•••${local.slice(-4)}`
}
