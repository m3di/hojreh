import { describe, expect, it } from 'vitest'
import { checkDiscount, discountState, emptyDiscount } from '../../app/forms/discount'
import { checkSelling, newDelivery, toDelivery, toSellingForm } from '../../app/forms/selling'
import { sellingSchema } from '../../shared/selling'

const selling = (delivery: unknown[] = []) => toSellingForm(sellingSchema.parse({ delivery }))

describe('the form for delivery', () => {
  it('gives back what it was made from, with countries that it does not show', () => {
    const delivery = [
      { id: 'post', name: { fa: 'پست' }, description: {}, priceType: 'fixed', price: 500_000, freeOver: null, regions: [{ country: 'IR', provinces: [] }], active: true },
      { id: 'courier', name: { fa: 'پیک' }, description: {}, priceType: 'fixed', price: 0, freeOver: 10, regions: [{ country: 'IR', provinces: ['tehran'] }, { country: 'AF', provinces: [] }], active: false },
      { id: 'freight', name: { fa: 'باربری' }, description: {}, priceType: 'collect', price: null, freeOver: null, regions: [{ country: 'IR', provinces: [] }], active: true },
      { id: 'abroad', name: { en: 'Abroad' }, description: {}, priceType: 'fixed', price: 1, freeOver: null, regions: [{ country: 'DE', provinces: [] }], active: true },
    ]
    expect(toDelivery(selling(delivery).delivery)).toEqual(delivery)
    expect(selling(delivery).delivery.map(({ area }) => area)).toEqual(['all', 'some', 'all', 'none'])
  })

  it('needs no price when the carrier collects it, and forgets one that was typed before', () => {
    const method = newDelivery('freight', [], { name: { en: 'Freight' }, priceType: 'collect', price: Number.NaN })
    expect(checkSelling({ ...selling(), delivery: [method] })).toEqual({})
    expect(toDelivery([method])[0]).toMatchObject({ priceType: 'collect', price: null })
  })

  it('never turns "no province chosen yet" into the whole country', () => {
    const form = { ...selling(), delivery: [newDelivery('courier', [], { name: { fa: 'پیک' }, price: 1, area: 'some' })] }
    expect(Object.keys(checkSelling(form))).toEqual(['delivery.0.provinces'])
  })

  it('asks for a name and a price, and makes its own ids', () => {
    expect(newDelivery('post', ['post', 'post-2']).id).toBe('post-3')
    expect(Object.keys(checkSelling({ ...selling(), delivery: [newDelivery('post', [])] }))).toEqual(['delivery.0.name', 'delivery.0.price'])
  })

  it('names a number that is empty or out of range', () => {
    const form = selling()
    expect(checkSelling(form)).toEqual({})
    expect(checkSelling({ ...form, hold: { ...form.hold, onlineMinutes: 5 }, limits: { ...form.limits, perItem: null } })).toMatchObject({
      'hold.onlineMinutes': { key: 'errors.fault.too_small', values: { limit: 15 } }, 'limits.perItem': { key: 'errors.fault.required' },
    })
  })
})

describe('the form for discount codes', () => {
  it('finds what is wrong before sending', () => {
    expect(Object.keys(checkDiscount(emptyDiscount()))).toEqual(['code', 'value'])
    const good = { ...emptyDiscount(), code: 'نوروز', value: 20 }
    expect(checkDiscount(good)).toEqual({})
    expect(Object.keys(checkDiscount({ ...good, value: 101, phoneLimit: 0, startsAt: '2027-02-02T00:00:00Z', endsAt: '2027-02-01T00:00:00Z' }))).toEqual(['value', 'phoneLimit', 'endsAt'])
  })

  it('says why a code does not work now', () => {
    const now = new Date('2027-01-10T00:00:00Z')
    const row = { active: true, startsAt: null, endsAt: null, totalLimit: null }
    const state = (values: object) => discountState({ ...row, ...values }, now)
    expect([state({}), state({ active: false }), state({ endsAt: now.toISOString() }), state({ startsAt: '2027-01-11T00:00:00Z' }), state({ totalLimit: 2, used: 2 })])
      .toEqual(['on', 'off', 'ended', 'later', 'used-up'])
  })
})
