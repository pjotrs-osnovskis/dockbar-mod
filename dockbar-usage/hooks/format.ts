// The file DockBar's AI usage widget reads, built the way its statusline.sh helper builds
// it (Sources/DockBar/Widgets/AIUsage/ClaudeSetup.swift). Pure, so the tests can check it.

export type Window = { percent: number | null; resets_at: number | null }

export type UsageFile = {
  version: 1
  tool: 'claude-code'
  updated: number
  session_id: string
  model: string
  config_dir: string
  context: { percent: number | null }
  five_hour: Window
  seven_day: Window
}

export type Measure = {
  context?: { percent?: number }
  rateLimits?: readonly { kind: string; percentUsed: number; resetsAt?: string }[]
}

/** DockBar's parser refuses files of 4096 bytes and more. */
export const maxBytes = 4000

/** The session id as the helper keeps it: letters, digits, `_` and `-`, at most 64. */
export const safeId = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)

const finite = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null)

const seconds = (iso?: string): number | null => {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : null
}

const window = (e: Measure, kind: string): Window => {
  const limit = e.rateLimits?.find(l => l.kind === kind)
  return { percent: finite(limit?.percentUsed), resets_at: seconds(limit?.resetsAt) }
}

/**
 * The file for one measurement. With no rate limits reported (none read yet in this
 * session), the limits already in this session's file are kept, so a terminal session's
 * helper numbers are never wiped.
 */
export const build = (
  e: Measure,
  sessionId: string,
  model: string,
  configDir: string,
  nowMs: number,
  previous?: Partial<UsageFile>,
): UsageFile => {
  const fresh = (e.rateLimits ?? []).some(l => l.kind === 'five_hour' || l.kind === 'seven_day')
  const keep = (w: unknown): Window => {
    const o = (w ?? {}) as Partial<Window>
    return { percent: finite(o.percent), resets_at: finite(o.resets_at) }
  }
  return {
    version: 1,
    tool: 'claude-code',
    updated: Math.floor(nowMs / 1000),
    session_id: sessionId,
    model: model.slice(0, 60),
    config_dir: configDir,
    context: { percent: finite(e.context?.percent) },
    five_hour: fresh || !previous ? window(e, 'five_hour') : keep(previous.five_hour),
    seven_day: fresh || !previous ? window(e, 'seven_day') : keep(previous.seven_day),
  }
}

/** Old files to remove: this mod's and the helper's session files after 3 days, their
 *  temporary files after an hour, and the oldest beyond 40 so DockBar never misses the
 *  newest. Only regular files, never a link or a folder, never statusline.sh. */
export type Entry = { name: string; kind: string; mtimeMs: number; isLink: boolean }

export const stale = (entries: readonly Entry[], nowMs: number): string[] => {
  const files = entries.filter(f => f.kind === 'file' && !f.isLink)
  const sessions = files.filter(f => /^[A-Za-z0-9_-]{1,64}\.json$/.test(f.name))
  const temps = files.filter(f => /^\.[A-Za-z0-9_-]{1,64}\.\d+(\.\d+)?\.tmp$/.test(f.name))
  const old = new Set<string>()
  for (const f of sessions) if (nowMs - f.mtimeMs > 3 * 86_400_000) old.add(f.name)
  for (const f of temps) if (nowMs - f.mtimeMs > 3_600_000) old.add(f.name)
  const kept = sessions.filter(f => !old.has(f.name)).sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const f of kept.slice(40)) old.add(f.name)
  return [...old]
}
