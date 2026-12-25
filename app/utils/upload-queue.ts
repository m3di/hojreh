/**
 * Sends files a few at a time. Kept free of Vue and of the network so that its rules can be tested: `send` does one
 * transfer, `onChange` hears about every step.
 */
export type UploadState = 'waiting' | 'sending' | 'processing' | 'done' | 'failed' | 'needs-size'

export interface UploadFacts { width?: number, height?: number, durationMs?: number }

export interface Upload<Source, Result> {
  readonly id: number
  readonly source: Source
  state: UploadState
  /** From 0 to 1, of the bytes that left this device. */
  progress: number
  /** Sizes that a person typed for a video whose file does not state them. */
  facts: UploadFacts
  result?: Result
  error?: unknown
}

/** What to do about a failed transfer. */
export type Verdict = { kind: 'busy', seconds: number } | { kind: 'needs-size' } | { kind: 'failed' }

export interface UploadQueueOptions<Source, Result> {
  /** The server gives each person this many transfers at once, shared with their agents. */
  limit: number
  send(upload: Upload<Source, Result>, onProgress: (sent: number) => void, signal: AbortSignal): Promise<Result>
  judge(error: unknown): Verdict
  onChange(uploads: readonly Upload<Source, Result>[]): void
  /** For tests. */
  wait?(ms: number): Promise<void>
}

/** After this many refusals in a row for one file, a person decides whether to go on. */
const MAX_BUSY = 20

export function createUploadQueue<Source, Result>(options: UploadQueueOptions<Source, Result>) {
  const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  let uploads: Upload<Source, Result>[] = []
  const running = new Map<number, AbortController>()
  const refusals = new Map<number, number>()
  let lastId = 0
  /** When the server says it is busy, nobody else in the queue should try either. */
  let paused = false

  const changed = () => options.onChange(uploads)

  function startNext() {
    if (paused) return
    for (const upload of uploads) {
      if (running.size >= options.limit) return
      if (upload.state === 'waiting' && !running.has(upload.id)) void transfer(upload)
    }
  }

  async function transfer(upload: Upload<Source, Result>) {
    const controller = new AbortController()
    running.set(upload.id, controller)
    Object.assign(upload, { state: 'sending', progress: 0, error: undefined })
    changed()
    let pause = 0
    try {
      upload.result = await options.send(upload, (sent) => {
        if (controller.signal.aborted) return
        upload.progress = Math.min(1, sent)
        // All bytes are there, but the server still makes the smaller versions.
        upload.state = sent >= 1 ? 'processing' : 'sending'
        changed()
      }, controller.signal)
      upload.state = 'done'
      upload.progress = 1
      refusals.delete(upload.id)
    }
    catch (error) {
      if (!controller.signal.aborted) {
        const verdict = options.judge(error)
        const count = (refusals.get(upload.id) ?? 0) + 1
        if (verdict.kind === 'busy' && count <= MAX_BUSY) {
          refusals.set(upload.id, count)
          upload.state = 'waiting'
          upload.progress = 0
          pause = verdict.seconds
        }
        else {
          upload.state = verdict.kind === 'needs-size' ? 'needs-size' : 'failed'
          upload.error = error
        }
      }
    }
    running.delete(upload.id)
    changed()
    if (pause && !paused) {
      paused = true
      await wait(pause * 1000)
      paused = false
    }
    startNext()
  }

  const find = (id: number) => uploads.find(upload => upload.id === id)

  return {
    add(sources: Iterable<Source>): Upload<Source, Result>[] {
      const added = [...sources].map(source => ({ id: ++lastId, source, state: 'waiting' as const, progress: 0, facts: {} }))
      uploads = [...uploads, ...added]
      changed()
      startNext()
      // The stored ones, not `added`, whose state is fixed in its type.
      return uploads.slice(-added.length || uploads.length)
    },
    retry(id: number, facts: UploadFacts = {}) {
      const upload = find(id)
      if (!upload || (upload.state !== 'failed' && upload.state !== 'needs-size')) return
      refusals.delete(id)
      Object.assign(upload, { state: 'waiting', facts: { ...upload.facts, ...facts }, error: undefined, progress: 0 })
      changed()
      startNext()
    },
    /** Stops a transfer, or takes a finished one off the list. The stored file stays. */
    remove(id: number) {
      running.get(id)?.abort()
      uploads = uploads.filter(upload => upload.id !== id)
      changed()
    },
    clearDone() {
      uploads = uploads.filter(upload => upload.state !== 'done')
      changed()
    },
    /** Whether leaving the page now would lose something. */
    isBusy: () => uploads.some(({ state }) => state === 'waiting' || state === 'sending' || state === 'processing'),
  }
}
