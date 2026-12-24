import { describe, expect, it } from 'vitest'
import { countFilters, readListQuery, writeListQuery } from '../../shared/list-query'

describe('the address of a list', () => {
  it('says the same after reading and writing, in one fixed order', () => {
    const query = { 'sort': 'price-asc', 'o.size': 'l,s', 'o.color': 'red', 'max': '900', 'available': '1' }
    const list = readListQuery(query)
    expect(list).toMatchObject({ available: true, maxPrice: 900, options: { size: ['l', 's'], color: ['red'] }, sort: 'price-asc' })
    expect(Object.entries(writeListQuery(list))).toEqual([['available', '1'], ['max', '900'], ['o.color', 'red'], ['o.size', 'l,s'], ['sort', 'price-asc']])
    expect(countFilters(list)).toBe(5)
    expect(countFilters(readListQuery({ sort: 'price-asc', cursor: 'x' }))).toBe(0)
  })

  it('ignores what makes no sense', () => {
    const odd = { 'min': '-5', 'max': '1e9', 'sort': 'drop table', 'o.': 'x', 'o.UPPER': 'x', 'o.color': '<b>,', 'available': ['yes'], 'utm_source': 'mail', 'cursor': null }
    expect(writeListQuery(readListQuery(odd))).toEqual({})
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`o.k${index}`, Array(99).fill(0).map((_, value) => `v${value}`).join(',')]))
    const { options } = readListQuery(many)
    expect(Object.keys(options)).toHaveLength(5)
    expect(options.k0).toHaveLength(30)
  })
})
