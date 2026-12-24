import { sql } from 'drizzle-orm'
import { compareVersions } from '../../../shared/versions'
import type { Installed } from '../../db/migrate'
import { updateStatus } from '../../updates'
import type { UpdateStatus } from '../../updates'
import { defineOperation } from '../define'
import { noInput } from '../inputs'

const GUIDE = 'https://github.com/m3di/hojreh/blob/main/docs/deployment.md'

const setVersion = (version: string) => `set HOJREH_VERSION=${version} in .env and run: docker compose up -d --wait`

/** What somebody with access to the server has to do. Nothing in the shop can do it. */
function upgradeSteps(from: string, { version: to, canGoBack }: NonNullable<UpdateStatus['newer']>): string[] {
  return [
    `Read the notes of version ${to} first. They say when compose.yaml changed too.`,
    'On the server, open the folder with compose.yaml and .env.',
    `If HOJREH_VERSION in .env is a number, change it to latest, or to ${to}.`,
    'Run: docker compose pull && docker compose up -d --wait',
    'The shop saves itself before it changes the database. Visitors wait for a moment.',
    canGoBack === false
      ? `Version ${from} does not run on the changed database. Going back needs the backup that the upgrade makes, and loses what was changed since. The guide has the steps.`
      : `If something is wrong, ${setVersion(from)}${canGoBack ? '' : '. It refuses to start if it is too old for the changed database.'}`,
  ]
}

export const getVersion = defineOperation({
  name: 'system.get-version',
  description: 'The version of Hojreh this shop runs, whether a newer one exists, the steps to upgrade for whoever maintains the server, and how to go back. No tool can do either.',
  kind: 'read',
  input: noInput,
  permission: 'settings.read',
  risk: 'direct',
  async run(ctx) {
    const status = updateStatus()
    const { rows: [installed] } = await ctx.db.execute<Pick<Installed, 'previous' | 'oldest'> & Record<string, unknown>>(sql`select previous, oldest from app_version`)
    const { previous = null, oldest = null } = installed ?? {}
    const works = previous && compareVersions(previous, status.version) < 0 && (!oldest || compareVersions(previous, oldest) >= 0)
    return {
      ...status,
      upgrade: status.newer && { steps: upgradeSteps(status.version, status.newer), guide: GUIDE },
      /** The version before this one, when it still runs on the database. */
      goBack: works ? { version: previous, step: `To go back, ${setVersion(previous)}` } : null,
    }
  },
})

export const systemOperations = [getVersion] as const
