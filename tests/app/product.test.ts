import { describe, expect, it } from 'vitest'
import { addOption, addValue, checkProduct, emptyProduct, explainProductFailure, removedVariants, removeOption, removeValue, toCreateInput, toSaveInput } from '../../app/forms/product'
import type { ProductForm } from '../../app/forms/product'

const color = { key: 'color', name: { en: 'Color' } }
const size = { key: 'size', name: { en: 'Size' } }
const value = (key: string) => ({ key, label: { en: key } })
const combinations = ({ variants }: Pick<ProductForm, 'variants'>) => variants.map(({ options }) => Object.values(options).join(' '))

function filled(): ProductForm {
  const form = emptyProduct()
  return { ...form, title: { fa: 'کیف' }, variants: [{ ...form.variants[0]!, price: 1000, stock: 4, sku: 'BAG' }] }
}

describe('options and variants', () => {
  it('give the first value to what is there, and make new variants for the next', () => {
    let form: Pick<ProductForm, 'options' | 'variants'> = addValue(addOption(filled(), color), 'color', value('red'))
    expect(form.variants).toMatchObject([{ options: { color: 'red' }, price: 1000, stock: 4, sku: 'BAG' }])
    form = addValue(form, 'color', value('blue'))
    // The same price, but not the code and stock of another thing.
    expect(form.variants[1]).toMatchObject({ options: { color: 'blue' }, price: 1000, stock: null, sku: '' })
    form = addValue(addValue(addOption(form, size), 'size', value('s')), 'size', value('m'))
    expect(combinations(form)).toEqual(['red s', 'red m', 'blue s', 'blue m'])
  })

  it('lose only the variants of a removed value, and keep a saved one when an option goes', () => {
    let form: Pick<ProductForm, 'options' | 'variants'> = filled()
    for (const key of ['red', 'blue']) form = addValue(addOption(form, color), 'color', value(key))
    form.variants[1]!.ref = 'V-2'
    expect(combinations(removeValue(form, 'color', 'red'))).toEqual(['blue'])
    const without = removeOption(form, 'color')
    expect(without.variants).toMatchObject([{ ref: 'V-2', options: {} }])
    expect(removedVariants(form.variants, [])).toEqual(['V-2'])
    expect(removeValue(removeValue(form, 'color', 'red'), 'color', 'blue')).toMatchObject({ options: [], variants: [{ ref: 'V-2' }] })
  })
})

describe('the product form', () => {
  it('says what is missing beside each field', () => {
    const form = emptyProduct()
    form.variants.push({ ...form.variants[0]!, price: Number.NaN, compareAtPrice: Number.NaN, stock: -1 })
    expect(Object.keys(checkProduct(form)).sort()).toEqual(['title', 'variants.0.price', 'variants.1.price', 'variants.1.stock', 'variants.1.compareAtPrice'].sort())
    expect(checkProduct({ ...filled(), variants: [...filled().variants, ...filled().variants] })).toEqual({ 'variants.1.sku': { key: 'errors.issue.sku_repeated' } })
    expect(checkProduct(filled())).toEqual({})
  })

  it('sends only what changed, and names the variants that go', () => {
    const before = { ...filled(), title: { fa: 'کیف', en: 'Bag' } }
    before.variants[0]!.ref = 'V-1'
    expect(toSaveInput('P-1', 3, before, structuredClone(before))).toEqual({ product: 'P-1', expectedRevision: 3 })
    const after = { ...before, title: { fa: 'کیف', en: '' }, variants: [{ ...before.variants[0]!, ref: undefined, stock: 2 }] }
    expect(toSaveInput('P-1', 3, before, after)).toMatchObject({ title: { en: null }, choices: { remove: ['V-1'], variants: [{ stock: 2, price: 1000 }] } })
  })

  it('leaves out options without values and addresses nobody typed', () => {
    const form = { ...filled(), ...addOption(filled(), color), slug: { fa: ' ', en: 'bag' } }
    expect(toCreateInput(form)).toMatchObject({ options: [], slug: { en: 'bag' } })
    expect(toCreateInput(form).slug).not.toHaveProperty('fa')
  })

  it('shows a taken code or address at its field', () => {
    const form = { ...filled(), slug: { en: 'My Bag' } }
    expect(explainProductFailure({ reason: 'sku_taken', sku: 'bag', usedBy: 'P-2' }, {}, form)).toHaveProperty(['variants.0.sku'])
    expect(explainProductFailure({ reason: 'slug_taken', slug: 'my-bag', usedBy: 'P-2' }, {}, form)).toHaveProperty(['slug.en'])
    expect(explainProductFailure(undefined, { 'choices.variants.0.price': { key: 'errors.issue.other' } }, form)).toHaveProperty(['variants.0.price'])
  })
})
