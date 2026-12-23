import { afterEach, describe, expect, it, vi } from 'vitest'
import { redactReport, reportFriction } from '../../server/mcp/friction'

afterEach(() => vi.unstubAllGlobals())

const OPERATIONS = ['theme.set-header', 'theme.publish']
const report = { title: 'theme_set_header refuses strip', whatHappened: 'Categories as a strip were refused.', tool: 'theme_set_header', errorCode: 'invalid_input' }

describe('friction reports', () => {
  it('prepares a search and a text, and sends nothing', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const result = reportFriction(report, { version: '1.2.3', operations: OPERATIONS })
    expect(fetch).not.toHaveBeenCalled()
    if (result.kind !== 'issue') throw new Error('expected an issue')
    const search = new URL(result.searchFirst)
    expect(search.origin + search.pathname).toBe('https://github.com/m3di/hojreh/issues')
    expect(search.searchParams.get('q')).toContain('is:issue theme_set_header')
    expect(result).toMatchObject({ posted: false, title: report.title })
    for (const part of ['Hojreh 1.2.3', '`theme_set_header`', '`invalid_input`', report.whatHappened]) expect(result.body).toContain(part)
    expect(result.next[0]).toContain('look for a similar issue')
    expect(result.next.at(-1)).toContain('only after they agree')
  })

  it('sends security problems to the private address, without a text to post', () => {
    for (const input of [{ ...report, securityProblem: true }, { ...report, whatHappened: 'The preview leaks the draft to everyone.' }]) {
      const result = reportFriction(input, { version: '1' })
      expect(result).toMatchObject({ kind: 'security', reportPrivatelyAt: 'https://github.com/m3di/hojreh/security/advisories/new' })
      expect(result).not.toHaveProperty('body')
    }
    expect(reportFriction({ ...report, whatHappened: 'Memory leaks in my own script.', securityProblem: false }, { version: '1' }).kind).toBe('issue')
  })

  it.each([
    ['https://my-shop.ir/fa?x=1', 'my-shop'],
    ['see my-shop.ir now', 'my-shop'],
    ['فروشگاه حجره.ایران باز نشد', 'حجره.ایران'],
    ['db-internal:5432 refused', 'db-internal'],
    ['10.20.30.40:8080', '10.20'],
    ['at 2a01:4f8:c17:b0f::2 it', '4f8'],
    ['mail leila.k+x@example.co.uk please', 'leila'],
    ['call 0912 345 6789', '345'],
    ['call +98 (912) 345-67-89', '912'],
    ['تماس ۰۹۱۲۳۴۵۶۷۸۹ بگیرید', '۹۱۲'],
    ['تماس ۰۹۱۲ ۳۴۵ ۶۷۸۹ بگیرید', '۳۴۵'],
    ['تماس ٠٩١٢٣٤٥٦٧٨٩', '٩١٢'],
    ['call 0912\u200E345\u200E6789', '345'],
    ['card ۶۰۳۷-۹۹۷۱-۱۲۳۴-۵۶۷۸', '۹۹۷۱'],
    ['Authorization: Bearer abc.def-123', 'abc.def'],
    ['password=hunter2!', 'hunter2'],
    ['"apiKey": "zz-top"', 'zz-top'],
    ['hojreh_pat_AbCdEf', 'AbCdEf'],
    ['key 9f86d081884c7d659a2feaa0c55ad015', '9f86'],
    ['id 6f1c2b34-0a1b-4c5d-8e9f-a0b1c2d3e4f5', '6f1c2b34'],
    ['Sam owner could not', 'Sam owner'],
    ['SAM  OWNER could not', 'OWNER'],
    ['در فروشگاه نيل‌گالري خطا داد', 'گالر'],
    ['media.nilgallery.ir is down', 'nilgallery'],
    ['orders.example.com refused', 'example'],
    ['style.example.com refused', 'example'],
    ['theme.publish.example.com refused', 'example'],
    ['see shop.md now', 'shop'],
    ['my password is hunter2', 'hunter2'],
    ['the password is: "hunter2"', 'hunter2'],
    ['password hunter2 fails', 'hunter2'],
    ['API key was zz-top', 'zz-top'],
    ['رمز عبور hunter2 است', 'hunter2'],
    ['گذرواژه: hunter2', 'hunter2'],
  ])('removes private parts of %j', (text, secret) => {
    const clean = redactReport(text, { names: ['Sam owner', 'فروشگاه نیل گالری'], operations: OPERATIONS })
    expect(clean).not.toContain(secret)
    expect(clean).toMatch(/\[\w+\]/)
  })

  it('keeps what a report needs', () => {
    const text = 'theme.set-header failed at 10:30:15 with composition.home.sections and variants.header.height, composition.home.sections.0.settings, e.g. 500 and 12,500,000 rial. See https://github.com/m3di/hojreh/issues/12'
    expect(redactReport(text, { names: ['Hojreh', 'حجره'], operations: OPERATIONS })).toBe(text)
    expect(redactReport('thanks @someone')).toBe('thanks (at)someone')
  })

  it('cleans every field', () => {
    const result = reportFriction({ ...report, title: 'my-shop.ir is slow', expected: 'mail a@b.example', tool: 'x 09121234567', errorCode: 'at shop.example' }, { version: '1' })
    expect(JSON.stringify(result)).not.toMatch(/my-shop|a@b|0912|shop\.example/)
  })

  it('keeps the shop out of the search too, which is opened before anybody agrees', () => {
    const result = reportFriction({ ...report, title: 'Nil Gallery: nilgallery preview is blank', tool: 'nilgallery' }, {
      version: '1', url: 'https://www.nilgallery.example', names: ['Nil Gallery'], operations: OPERATIONS,
    })
    expect(JSON.stringify(result)).not.toMatch(/nil\W*gallery/i)
    expect(result).toMatchObject({ searchFirst: expect.stringContaining('preview') })
  })
})
