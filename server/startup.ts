type State = { status: 'starting' } | { status: 'ready' } | { status: 'failed' }

let state: State = { status: 'starting' }
let started: Promise<void> = Promise.resolve()

/** Nitro does not wait for plugins, so requests wait here until the database is migrated. */
export function trackStartup(work: Promise<void>): void {
  state = { status: 'starting' }
  started = work.then(
    () => { state = { status: 'ready' } },
    () => { state = { status: 'failed' } },
  )
}

export const startupStatus = () => state.status

export async function whenStarted(): Promise<boolean> {
  await started
  return state.status === 'ready'
}
