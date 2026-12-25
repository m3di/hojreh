import type { Language } from './languages'

/**
 * Where a shop can deliver. A country listed here has its provinces as a choice; any other country (ISO 3166 code)
 * works too, with the province as free text. To add one, add its list.
 */
export interface Province {
  id: string
  name: Record<Language, string>
}

const province = (id: string, fa: string, en: string): Province => ({ id, name: { fa, en } })

export const PROVINCES: Record<string, Province[]> = {
  IR: [
    province('alborz', 'البرز', 'Alborz'),
    province('ardabil', 'اردبیل', 'Ardabil'),
    province('azerbaijan-east', 'آذربایجان شرقی', 'East Azerbaijan'),
    province('azerbaijan-west', 'آذربایجان غربی', 'West Azerbaijan'),
    province('bushehr', 'بوشهر', 'Bushehr'),
    province('chaharmahal-bakhtiari', 'چهارمحال و بختیاری', 'Chaharmahal and Bakhtiari'),
    province('fars', 'فارس', 'Fars'),
    province('gilan', 'گیلان', 'Gilan'),
    province('golestan', 'گلستان', 'Golestan'),
    province('hamadan', 'همدان', 'Hamadan'),
    province('hormozgan', 'هرمزگان', 'Hormozgan'),
    province('ilam', 'ایلام', 'Ilam'),
    province('isfahan', 'اصفهان', 'Isfahan'),
    province('kerman', 'کرمان', 'Kerman'),
    province('kermanshah', 'کرمانشاه', 'Kermanshah'),
    province('khorasan-north', 'خراسان شمالی', 'North Khorasan'),
    province('khorasan-razavi', 'خراسان رضوی', 'Razavi Khorasan'),
    province('khorasan-south', 'خراسان جنوبی', 'South Khorasan'),
    province('khuzestan', 'خوزستان', 'Khuzestan'),
    province('kohgiluyeh-boyer-ahmad', 'کهگیلویه و بویراحمد', 'Kohgiluyeh and Boyer-Ahmad'),
    province('kurdistan', 'کردستان', 'Kurdistan'),
    province('lorestan', 'لرستان', 'Lorestan'),
    province('markazi', 'مرکزی', 'Markazi'),
    province('mazandaran', 'مازندران', 'Mazandaran'),
    province('qazvin', 'قزوین', 'Qazvin'),
    province('qom', 'قم', 'Qom'),
    province('semnan', 'سمنان', 'Semnan'),
    province('sistan-baluchestan', 'سیستان و بلوچستان', 'Sistan and Baluchestan'),
    province('tehran', 'تهران', 'Tehran'),
    province('yazd', 'یزد', 'Yazd'),
    province('zanjan', 'زنجان', 'Zanjan'),
  ],
}

export const COUNTRY_CODE = /^[A-Z]{2}$/

export function countryName(code: string, language: Language): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code
  }
  catch {
    return code
  }
}

/** The name of a province from the list, or the text a customer typed for a country without one. */
export function provinceName(country: string, value: string, language: Language): string {
  return PROVINCES[country]?.find(item => item.id === value)?.name[language] ?? value
}
