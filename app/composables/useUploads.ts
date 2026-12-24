import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from './useOperation'
import { createUploadQueue } from '~/utils/upload-queue'
import type { Upload, UploadFacts, Verdict } from '~/utils/upload-queue'

export type MediaItem = Serialized<OperationOutput<'media.list'>>['items'][number]
export type MediaUpload = Upload<File, MediaItem>

/** What the server takes. iPhones turn their HEIC photos into JPEG for a field that asks for these. */
export const MEDIA_TYPES = 'image/jpeg,image/png,image/webp,image/avif,image/gif,video/mp4,video/webm'

/** The server gives each person four transfers at once. */
const TRANSFERS = 4

type Query = Record<string, string | number | undefined>

/** One request with the file as its body. `fetch` cannot say how much of a body was sent, so this is the older way. */
function sendFile(file: Blob, query: Query, requestId: string, onProgress?: (sent: number) => void, signal?: AbortSignal): Promise<MediaItem> {
  const address = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => value === undefined ? [] : [[name, String(value)]]))
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    const fail = () => reject(Object.assign(new Error('Upload failed'), request.status
      ? { data: request.response as unknown, statusCode: request.status }
      : { name: 'FetchError' }))
    request.open('POST', `/api/panel/media?${address}`)
    request.setRequestHeader('idempotency-key', requestId)
    request.responseType = 'json'
    request.upload.onprogress = event => event.lengthComputable && onProgress?.(event.loaded / event.total)
    request.onload = () => request.status === 200 ? resolve((request.response as { result: MediaItem }).result) : fail()
    request.onerror = fail
    request.onabort = fail
    signal?.addEventListener('abort', () => request.abort())
    request.send(file)
  })
}

/** Size, length and a still picture of a video, as far as this browser can play it. */
async function readVideo(file: File): Promise<{ facts: UploadFacts, poster: Blob | null }> {
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  const event = (name: string) => new Promise<boolean>((resolve) => {
    video.addEventListener(name, () => resolve(true), { once: true })
    video.addEventListener('error', () => resolve(false), { once: true })
    setTimeout(resolve, 8000, false)
  })
  try {
    Object.assign(video, { muted: true, playsInline: true, preload: 'auto' })
    const loaded = event('loadeddata')
    video.src = url
    if (!await loaded || !video.videoWidth) return { facts: {}, poster: null }
    const { videoWidth: width, videoHeight: height, duration } = video
    const facts = { width, height, durationMs: Number.isFinite(duration) ? Math.round(duration * 1000) : undefined }
    const shown = event('seeked')
    // The very first picture of a video is often black.
    video.currentTime = Math.min(1, (Number.isFinite(duration) ? duration : 0) / 3)
    if (!await shown) return { facts, poster: null }
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    return { facts, poster: await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9)) }
  }
  catch {
    return { facts: {}, poster: null }
  }
  finally {
    URL.revokeObjectURL(url)
    video.removeAttribute('src')
  }
}

function judge(error: unknown): Verdict {
  const { details } = apiFailure(error)
  if (details?.reason === 'media_busy') return { kind: 'busy', seconds: Number(details.retryAfterSeconds) || 10 }
  return details?.reason === 'size_needed' ? { kind: 'needs-size' } : { kind: 'failed' }
}

function createUploads() {
  const uploads = shallowRef<MediaUpload[]>([])
  /** Finished items, newest last, so that a page can show them without loading its list again. */
  const finished = shallowRef<MediaItem[]>([])

  /** One for each file on the list, so that trying again after a lost answer stores it once. */
  const requestIds = new Map<number, string>()

  const queue = createUploadQueue<File, MediaItem>({
    limit: TRANSFERS,
    judge,
    onChange: list => void (uploads.value = list.map(upload => ({ ...upload }))),
    async send({ id, source, facts }, onProgress, signal) {
      const name = source.name.replace(/\.[^.]+$/, '').slice(0, 120)
      const video = source.type.startsWith('video/') ? await readVideo(source) : null
      const requestId = requestIds.get(id) ?? newRequestId()
      requestIds.set(id, requestId)
      let item = await sendFile(source, { name, ...video?.facts, ...facts }, requestId, onProgress, signal).catch((error) => {
        // It is the same file, even if this time the browser read something else about it.
        const saved = savedBefore<MediaItem>(error)
        if (saved) return saved
        throw error
      })
      if (video?.poster) {
        // The video is stored whatever happens to its picture; a poster can be chosen later.
        try {
          const poster = await sendFile(video.poster, { name: `${name.slice(0, 110)} (poster)` }, newRequestId(), undefined, signal)
          const { result } = await $fetch<{ result: MediaItem }>('/api/panel/operations/media.update', { method: 'POST', body: { media: item.ref, poster: poster.ref } })
          item = result
        }
        catch { /* Told by the missing poster in the library. */ }
      }
      finished.value = [...finished.value, item]
      return item
    },
  })
  window.addEventListener('beforeunload', (event) => { if (queue.isBusy()) event.preventDefault() })
  return { queue, uploads, finished }
}

let shared: ReturnType<typeof createUploads> | undefined

/** The uploads of this browser tab. They go on while the person moves between pages of the panel. */
export function useUploads() {
  if (import.meta.server) return null
  return shared ??= createUploads()
}
