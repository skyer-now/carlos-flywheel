// 生成/复用当日 public-release 发版窗口的随机延迟目标时间。
// 平台适配：调度仍在 11:00 / 17:00 触发（不改 cron），任务内等待随机 10–60 分钟后推送；
// 同一窗口目标时间不得与最近 5 天内同一窗口的目标时间相同。同一天重复运行复用原计划（幂等）。
import {
  parseArgs, readState, writeState, shanghaiParts, shanghaiDateOffset, pad2, isoFromShanghai,
} from './_lib.mjs'

const WINDOWS = [
  { key: '1100', base: '11:00', baseMinutes: 11 * 60 },
  { key: '1700', base: '17:00', baseMinutes: 17 * 60 },
]
const MIN_OFFSET = 10
const MAX_OFFSET = 60
const HISTORY_DAYS_CHECKED = 5
const HISTORY_DAYS_KEPT = 14
const MAX_ATTEMPTS = 500

const args = parseArgs()
const now = args.now ? new Date(args.now) : new Date()
const today = shanghaiParts(now).date
const state = readState()

// 历史记录结构：state.releaseJitterHistory = [{ date, windows: { '1100': { targetMinutes, target }, '1700': {...} } }]
const history = Array.isArray(state.releaseJitterHistory) ? state.releaseJitterHistory.slice() : []
const byDate = new Map(history.filter(h => h && h.date).map(h => [h.date, h]))

const recentDates = []
for (let i = 1; i <= HISTORY_DAYS_CHECKED; i++) recentDates.push(shanghaiDateOffset(today, -i))

function usedMinutes(windowKey) {
  const used = new Map()
  for (const date of recentDates) {
    const entry = byDate.get(date)
    const w = entry?.windows?.[windowKey]
    if (w && Number.isInteger(w.targetMinutes)) used.set(w.targetMinutes, date)
  }
  return used
}

function rollWindow(windowKey, baseMinutes) {
  const used = usedMinutes(windowKey)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const offset = MIN_OFFSET + Math.floor(Math.random() * (MAX_OFFSET - MIN_OFFSET + 1))
    const targetMinutes = baseMinutes + offset
    if (!used.has(targetMinutes)) return { offsetMinutes: offset, targetMinutes, collisionAvoided: attempt > 0 }
  }
  // 极端情况：在范围内线性寻找未占用分钟（5 天最多占用 5 个值，不会耗尽 51 个候选）。
  for (let offset = MIN_OFFSET; offset <= MAX_OFFSET; offset++) {
    const targetMinutes = baseMinutes + offset
    if (!used.has(targetMinutes)) return { offsetMinutes: offset, targetMinutes, collisionAvoided: true }
  }
  throw new Error(`无法为窗口 ${windowKey} 生成与最近 ${HISTORY_DAYS_CHECKED} 天不同的目标时间`)
}

const existing = state.releaseJitter?.date === today ? state.releaseJitter : null
const windows = {}
let reused = Boolean(existing)
let changed = false

for (const w of WINDOWS) {
  if (existing?.windows?.[w.key]) {
    windows[w.key] = existing.windows[w.key]
    continue
  }
  const rolled = rollWindow(w.key, w.baseMinutes)
  windows[w.key] = {
    base: w.base,
    offsetMinutes: rolled.offsetMinutes,
    targetMinutes: rolled.targetMinutes,
    target: `${pad2(Math.floor(rolled.targetMinutes / 60))}:${pad2(rolled.targetMinutes % 60)}`,
    targetIso: isoFromShanghai(today, rolled.targetMinutes),
    collisionAvoided: rolled.collisionAvoided,
  }
  changed = true
}

if (!existing) reused = false

const plan = {
  date: today,
  generatedAt: existing?.generatedAt || shanghaiParts(now).iso,
  offsetRangeMinutes: [MIN_OFFSET, MAX_OFFSET],
  historyDaysChecked: HISTORY_DAYS_CHECKED,
  windows,
}

const historyEntry = {
  date: today,
  windows: Object.fromEntries(WINDOWS.map(w => [w.key, {
    targetMinutes: windows[w.key].targetMinutes,
    target: windows[w.key].target,
  }])),
}

if (!args.dryRun) {
  state.releaseJitter = plan
  const merged = new Map(byDate)
  merged.set(today, historyEntry)
  const kept = [...merged.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-HISTORY_DAYS_KEPT)
  state.releaseJitterHistory = kept
  writeState(state)
}

const output = {
  ok: true,
  dryRun: Boolean(args.dryRun),
  date: today,
  reused: Boolean(existing) && !changed,
  windows,
  historyDaysChecked: HISTORY_DAYS_CHECKED,
  recentTargets: recentDates.map(date => {
    const entry = byDate.get(date)
    return entry ? { date, windows: entry.windows } : { date, windows: null }
  }),
}
process.stdout.write(JSON.stringify(output, null, 2) + '\n')
