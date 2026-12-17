import type { EngineInterface, Register } from 'claude-code'
import { build, maxBytes, safeId, stale, type UsageFile } from './format'

// Feeds DockBar's AI usage widget after every reply, in every Claude Code session (the
// desktop app runs no status line). Writes only into DockBar's own folder on this Mac, and only
// while DockBar's AI usage is connected. Nothing leaves the Mac: no network, no model calls, no
// processes.

/** Connected: DockBar or this mod wrote it. Not `.json`, so DockBar never reads it as a session. */
export const marker = 'dockbar-connected'
/** Disconnect in DockBar wrote it: write nothing until DockBar connects again. */
export const disconnected = 'dockbar-disconnected'

const isFile = async ($: EngineInterface, path: string) =>
  (await $.fs.stat(path).catch(() => undefined))?.kind === 'file'

/** DockBar's folder while AI usage is connected; nothing for a child session. */
async function folder($: EngineInterface): Promise<string | undefined> {
  // Subagents and other child sessions would take over the Context figure.
  if (await $.env.get('CLAUDE_CODE_CHILD_SESSION')) return undefined
  const home = await $.env.get('HOME')
  if (!home) return undefined
  // DockBar makes this folder; without it DockBar isn't showing AI usage on this Mac.
  const dir = `${home}/Library/Application Support/io.limedot.DockBar/claude`
  const stat = await $.fs.stat(dir).catch(() => undefined)
  if (!stat || stat.kind !== 'dir' || stat.isLink) return undefined
  // The status line helper (DockBar before 0.10) counts as connected too.
  if ((await isFile($, `${dir}/${marker}`)) || (await isFile($, `${dir}/statusline.sh`))) return dir
  if (await $.fs.stat(`${dir}/${disconnected}`).then(() => true, () => false)) return undefined
  // Installing this mod is the person's choice to connect: say so for DockBar.
  await $.fs.write(`${dir}/${marker}`, '')
  return dir
}

export const register: Register = on => {
  let count = 0

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    try {
      const dir = await folder($)
      if (dir) {
        const now = await $.clock.now()
        for (const name of stale(await $.fs.list(dir), now)) await $.fs.remove(`${dir}/${name}`).catch(() => {})
      }
    } catch {}
    return result
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    try {
      const dir = await folder($)
      const id = safeId(await $.session.id())
      if (!dir || !id) return result
      const target = `${dir}/${id}.json`
      let previous: Partial<UsageFile> | undefined
      if (!(e.rateLimits ?? []).length) {
        previous = await $.fs.read(target).then(t => JSON.parse(t) as Partial<UsageFile>).catch(() => undefined)
      }
      const now = await $.clock.now()
      const file = build(e, id, await $.session.model(), (await $.env.get('CLAUDE_CONFIG_DIR')) ?? '', now, previous)
      const text = JSON.stringify(file)
      if (new TextEncoder().encode(text).length >= maxBytes) return result
      const temp = `${dir}/.${id}.${Math.floor(now)}.${++count}.tmp`
      await $.fs.write(temp, text)
      await $.fs.rename(temp, target)
    } catch {}
    return result
  })
}
