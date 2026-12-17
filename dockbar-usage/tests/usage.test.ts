import { expect, mock, test } from 'claude-code/testing'
import { build, safeId, stale } from '../hooks/format'

const HOME = '/tmp/fake-home'
const DIR = `${HOME}/Library/Application Support/io.limedot.DockBar/claude`
const NOW = Date.parse('2026-12-11T15:00:00Z')
const LIMITS = [
  { kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-12-11T16:30:00Z' },
  { kind: 'seven_day', percentUsed: 4, resetsAt: '2026-12-12T03:00:00+02:00' },
  { kind: 'spend_limit', percentUsed: 50 },
]

type World = { helper?: boolean; marker?: boolean; off?: boolean; folder?: 'dir' | 'file' | 'link' | 'none'; existing?: string; failWrite?: boolean; env?: Record<string, string> }

function world(on: any, w: World = {}) {
  const writes: { path: string; text: string }[] = []
  const renames: { from: string; to: string }[] = []
  const removed: string[] = []
  mock.env(on, { HOME, ...(w.env ?? {}) })
  mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: 'abc-123' }))
  on('session.model', () => ({ value: 'Opus 5.5' }))
  on('fs.stat', (_: unknown, e: { path: string }) => {
    const folder = w.folder ?? 'dir'
    if (e.path === DIR) {
      if (folder === 'none') throw new Error(`fs.stat ${e.path} failed: ENOENT`)
      return { value: { kind: folder === 'link' ? 'other' : folder, size: 0, mtimeMs: 0, isLink: folder === 'link', version: 1 } }
    }
    if (e.path === `${DIR}/statusline.sh` && (w.helper ?? true)) return { value: { kind: 'file', size: 10, mtimeMs: 0, isLink: false, version: 1 } }
    if (e.path === `${DIR}/dockbar-connected` && w.marker) return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, version: 1 } }
    if (e.path === `${DIR}/dockbar-disconnected` && w.off) return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, version: 1 } }
    throw new Error(`fs.stat ${e.path} failed: ENOENT`)
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    if (w.existing && e.path === `${DIR}/abc-123.json`) return { value: w.existing }
    throw new Error(`fs.read ${e.path} failed: ENOENT`)
  })
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    if (w.failWrite) throw new Error('fs.write failed: EACCES')
    writes.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  on('fs.rename', (_: unknown, e: { from: string; to: string }) => (renames.push(e), { value: undefined }))
  on('fs.remove', (_: unknown, e: { path: string }) => (removed.push(e.path), { value: undefined }))
  on('session.measure', (_: unknown, e: { changed: string[] }) => ({ changed: e.changed }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  return { writes, renames, removed }
}

const measure = (rateLimits = LIMITS, percent: number | undefined = 4) =>
  ({ context: { window: 200000, ...(percent === undefined ? {} : { percent }) }, rateLimits, changed: ['context'] }) as any

test('writes the helper\'s file, in one step, after each measure', async ($, on) => {
  const w = world(on)
  const r = await $.session.measure(measure())
  expect(r).toEqual({ changed: ['context'] })
  expect(w.writes.length).toBe(1)
  expect(w.writes[0].path.startsWith(`${DIR}/.abc-123.`)).toBe(true)
  expect(w.writes[0].path.endsWith('.tmp')).toBe(true)
  expect(w.renames).toEqual([{ from: w.writes[0].path, to: `${DIR}/abc-123.json` }])
  expect(w.writes[0].text).toBe(JSON.stringify({
    version: 1, tool: 'claude-code', updated: NOW / 1000, session_id: 'abc-123', model: 'Opus 5.5', config_dir: '',
    context: { percent: 4 },
    five_hour: { percent: 23.5, resets_at: Date.parse('2026-12-11T16:30:00Z') / 1000 },
    seven_day: { percent: 4, resets_at: Date.parse('2026-12-12T01:00:00Z') / 1000 },
  }))
})

for (const [name, w] of [['disconnected in DockBar', { helper: false, off: true }], ['no folder', { folder: 'none' }], ['folder is a file', { folder: 'file' }], ['folder is a link', { folder: 'link' }]] as [string, World][]) {
  test(`writes nothing when ${name}`, async ($, on) => {
    const seen = world(on, w)
    await $.session.measure(measure())
    expect(seen.writes.length + seen.renames.length).toBe(0)
  })
}

test('a subagent session writes nothing', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CODE_CHILD_SESSION: '1' } })
  await $.session.measure(measure())
  expect(w.writes.length).toBe(0)
})

test('no limits reported yet keeps the ones already in this session\'s file', async ($, on) => {
  const existing = JSON.stringify(build({ rateLimits: LIMITS }, 'abc-123', 'Opus 5.5', '', NOW - 60_000))
  const w = world(on, { existing })
  await $.session.measure(measure([]))
  const file = JSON.parse(w.writes[0].text)
  expect(file.five_hour.percent).toBe(23.5)
  expect(file.seven_day.percent).toBe(4)
})

test('a failed write never breaks the session', async ($, on) => {
  world(on, { failWrite: true })
  expect(await $.session.measure(measure())).toEqual({ changed: ['context'] })
})

test('the config folder is written as given', async ($, on) => {
  const w = world(on, { env: { CLAUDE_CONFIG_DIR: '/Users/x/.claude-work' } })
  await $.session.measure(measure())
  expect(JSON.parse(w.writes[0].text).config_dir).toBe('/Users/x/.claude-work')
})

test('the file rules', async () => {
  const only5 = build({ rateLimits: [LIMITS[0]] }, 'a', 'm', '', NOW)
  expect(only5.seven_day).toEqual({ percent: null, resets_at: null })
  const none = build({ rateLimits: [] }, 'a', 'm', '', NOW)
  expect(none.five_hour).toEqual({ percent: null, resets_at: null })
  expect(none.context).toEqual({ percent: null })
  const bad = build({ rateLimits: [{ kind: 'five_hour', percentUsed: NaN, resetsAt: 'soon' }] }, 'a', 'm', '', NOW)
  expect(bad.five_hour).toEqual({ percent: null, resets_at: null })
  expect(safeId('Abc_12-x/../../etc')).toBe('Abc_12-xetc')
  expect(safeId('../..')).toBe('')
  expect(safeId('x'.repeat(80)).length).toBe(64)
})

test('cleanup removes only old session and temporary files, and the oldest beyond 40', async () => {
  const day = 86_400_000
  const f = (name: string, age: number, kind = 'file', isLink = false) => ({ name, kind, mtimeMs: NOW - age, isLink })
  const gone = stale([
    f('old.json', 4 * day), f('new.json', 60_000), f('statusline.sh', 30 * day),
    f('.old.123.tmp', 2 * 3_600_000), f('.new.123.1.tmp', 60_000), f('link.json', 0, 'other', true),
    f('dir.json', 9 * day, 'dir'), f('notes.txt', 9 * day),
  ], NOW)
  expect(gone.sort()).toEqual(['.old.123.tmp', 'old.json'])
  const many = Array.from({ length: 45 }, (_, i) => f(`s${i}.json`, i * 1000))
  expect(stale(many, NOW).sort()).toEqual(['s40.json', 's41.json', 's42.json', 's43.json', 's44.json'])
})

test('cleanup runs at session start', async ($, on) => {
  const w = world(on)
  on('fs.list', () => ({ value: [{ name: 'old.json', kind: 'file', mtimeMs: NOW - 5 * 86_400_000, isLink: false, size: 1 }] }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  expect(w.removed).toEqual([`${DIR}/old.json`])
})

test('connects by itself the first time: writes the marker, then the numbers', async ($, on) => {
  const w = world(on, { helper: false })
  await $.session.measure(measure())
  expect(w.writes[0]).toEqual({ path: `${DIR}/dockbar-connected`, text: '' })
  expect(w.renames[0].to).toBe(`${DIR}/abc-123.json`)
})

test('the marker alone is enough, and writes no second marker', async ($, on) => {
  const w = world(on, { helper: false, marker: true })
  await $.session.measure(measure())
  expect(w.writes.length).toBe(1)
  expect(w.renames[0].to).toBe(`${DIR}/abc-123.json`)
})

test('after Disconnect in DockBar it writes nothing at all', async ($, on) => {
  const w = world(on, { helper: false, off: true })
  await $.session.measure(measure())
  expect(w.writes.length + w.renames.length).toBe(0)
})
