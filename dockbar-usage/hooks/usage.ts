import type { EngineInterface, Register } from 'claude-code'
import { build, maxBytes, safeId, stale, type UsageFile } from './format'

// Feeds DockBar's AI usage widget after every reply, in every Claude Code session (the
// desktop app runs no status line). Writes only into DockBar's own folder on this Mac, and
// only once DockBar's AI usage was set up there (its statusline.sh is present). Nothing
// leaves the Mac: no network, no model calls, no processes.

/** DockBar's folder, when AI usage is set up there; nothing for a child session. */
async function folder($: EngineInterface): Promise<string | undefined> {
  // Subagents and other child sessions would take over the Context figure.
  if (await $.env.get('CLAUDE_CODE_CHILD_SESSION')) return undefined
  const home = await $.env.get('HOME')
  if (!home) return undefined
  const dir = `${home}/Library/Application Support/io.limedot.DockBar/claude`
  const stat = await $.fs.stat(dir).catch(() => undefined)
  if (!stat || stat.kind !== 'dir' || stat.isLink) return undefined
  const helper = await $.fs.stat(`${dir}/statusline.sh`).catch(() => undefined)
  return helper && helper.kind === 'file' ? dir : undefined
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
