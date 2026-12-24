import type { Database } from '../db/client'
import { toOperationError } from '../operations/runner'
import { claimJob, finishJob, postponeJob } from './queue'
import type { Job } from './queue'

/** Does the job. A date means "again then"; nothing means that it is done. It can run twice, so it must not mind. */
export type JobHandler = (job: Job, now: Date) => Promise<Date | undefined>

const POLL_MS = 5000
const PARALLEL = 3

/** 10 seconds, 20, 40 … up to an hour. It never gives up: a job forgotten here could be somebody's money. */
export const retryDelay = (attempts: number) => Math.min(10_000 * 2 ** (attempts - 1), 60 * 60 * 1000)

/** Runs one job that is due. False when there is none. */
export async function runNextJob(db: Database, handler: JobHandler, now = new Date()): Promise<boolean> {
  const job = await claimJob(db, now)
  if (!job) return false
  try {
    const again = await handler(job, now)
    await (again ? postponeJob(db, job, again, { wentWell: true }) : finishJob(db, job))
  }
  catch (error) {
    toOperationError(error, `job ${job.type}`)
    await postponeJob(db, job, new Date(now.getTime() + retryDelay(job.attempts)), { wentWell: false })
  }
  return true
}

/** Looks for jobs every few seconds. Returns how to stop, which waits for those that are running. */
export function startWorker(db: Database, handler: JobHandler): () => Promise<void> {
  let stopped = false
  const sleeping = new Set<() => void>()
  async function work() {
    while (!stopped) {
      // The database may be away for a moment. The next round tries again.
      const found = await runNextJob(db, handler).catch(error => void toOperationError(error, 'jobs'))
      if (found || stopped) continue
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer)
          sleeping.delete(wake)
          resolve()
        }
        const timer = setTimeout(wake, POLL_MS)
        sleeping.add(wake)
      })
    }
  }
  const running = Array.from({ length: PARALLEL }, work)
  return async () => {
    stopped = true
    for (const wake of sleeping) wake()
    await Promise.all(running)
  }
}
