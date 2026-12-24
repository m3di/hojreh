import { describe, expect, it } from 'vitest'
import { createUploadQueue } from '../../app/utils/upload-queue'
import type { Upload, Verdict } from '../../app/utils/upload-queue'

type Item = Upload<string, string>
const tick = () => new Promise(resolve => setTimeout(resolve))

function setup(judge: (error: unknown) => Verdict = () => ({ kind: 'failed' })) {
  const sent: { upload: Item, facts: object, resolve(): void, reject(error?: unknown): void, progress(value: number): void, signal: AbortSignal }[] = []
  const waits: { ms: number, end(): void }[] = []
  let shown: readonly Item[] = []
  const queue = createUploadQueue<string, string>({
    limit: 4,
    judge,
    onChange: uploads => void (shown = uploads),
    wait: ms => new Promise(end => void waits.push({ ms, end })),
    send: (upload, progress, signal) => new Promise((resolve, reject) => {
      sent.push({ upload, facts: { ...upload.facts }, progress, signal, resolve: () => resolve(`M-${upload.id}`), reject })
    }),
  })
  return { queue, sent, waits, states: () => shown.map(({ state }) => state) }
}

describe('the upload queue', () => {
  it('sends four at a time and starts the next when one is done', async () => {
    const { queue, sent, states } = setup()
    queue.add(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(sent).toHaveLength(4)
    expect(states()).toEqual(['sending', 'sending', 'sending', 'sending', 'waiting', 'waiting'])
    sent[1]!.progress(1)
    expect(states()[1]).toBe('processing')
    sent[1]!.resolve()
    await tick()
    expect(sent.map(({ upload }) => upload.source)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(states()[1]).toBe('done')
    expect(queue.isBusy()).toBe(true)
  })

  it('waits as long as the server asks, and holds everything else back meanwhile', async () => {
    const { queue, sent, waits, states } = setup(() => ({ kind: 'busy', seconds: 7 }))
    queue.add(['a'])
    sent[0]!.reject()
    await tick()
    expect([waits[0]!.ms, states()]).toEqual([7000, ['waiting']])
    queue.add(['b'])
    expect(sent).toHaveLength(1)
    waits[0]!.end()
    await tick()
    expect(sent.map(({ upload }) => upload.source)).toEqual(['a', 'a', 'b'])
  })

  it('gives up on a file that is refused again and again', async () => {
    const { queue, sent, waits, states } = setup(() => ({ kind: 'busy', seconds: 1 }))
    queue.add(['a'])
    for (let round = 0; round < 30 && states()[0] !== 'failed'; round++) {
      sent.at(-1)!.reject()
      await tick()
      waits.at(-1)?.end()
      await tick()
    }
    expect([states(), sent.length]).toEqual([['failed'], 21])
  })

  it('asks for the size of a video, and sends it again with the answer', async () => {
    const { queue, sent, states } = setup(() => ({ kind: 'needs-size' }))
    const [upload] = queue.add(['clip'])
    sent[0]!.reject()
    await tick()
    expect(states()).toEqual(['needs-size'])
    queue.retry(upload!.id, { width: 1080, height: 1920 })
    expect(sent[1]!.facts).toEqual({ width: 1080, height: 1920 })
  })

  it('goes on after a failure, and after one that a person cancels', async () => {
    const { queue, sent, states } = setup()
    const uploads = queue.add(['a', 'b', 'c', 'd', 'e', 'f'])
    sent[0]!.reject(new Error('no'))
    await tick()
    expect(states()[0]).toBe('failed')
    expect(sent).toHaveLength(5)
    queue.remove(uploads[1]!.id)
    expect(sent[1]!.signal.aborted).toBe(true)
    sent[1]!.reject()
    await tick()
    expect(sent.at(-1)!.upload.source).toBe('f')
    expect(states()).toHaveLength(5)
  })
})
