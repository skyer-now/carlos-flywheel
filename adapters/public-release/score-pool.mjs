// 候选池五维加权打分（L/V/T/R/N）。
// 日志复盘已使用：总分 = 0.30L + 0.25V + 0.20T + 0.15R + 0.10N；
// 日志复盘跳过（L 为 null/"N/A"）：总分 = (0.25V + 0.20T + 0.15R + 0.10N) / 0.70，不得编造日志证据。
import fs from 'node:fs'
import { parseArgs } from './_lib.mjs'

const args = parseArgs()
let raw = ''
if (args.input) raw = fs.readFileSync(args.input, 'utf8')
else if (args.stdin) raw = fs.readFileSync(0, 'utf8')
else {
  process.stderr.write('用法：node scripts/score-pool.mjs --input candidates.json 或 --stdin\n')
  process.exit(1)
}

let candidates
try { candidates = JSON.parse(raw) } catch (e) {
  process.stderr.write(`输入不是合法 JSON：${e.message}\n`)
  process.exit(1)
}
if (!Array.isArray(candidates) || !candidates.length) {
  process.stderr.write('输入必须是非空候选数组\n')
  process.exit(1)
}

const WEIGHTS = { L: 0.30, V: 0.25, T: 0.20, R: 0.15, N: 0.10 }
const KEYS = ['V', 'T', 'R', 'N']

function validateScore(name, key, value, allowNull) {
  if (allowNull && (value === null || value === undefined || value === 'N/A')) return null
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error(`候选「${name}」的 ${key} 必须是 1–5 的整数${allowNull ? ' 或 null/N/A' : ''}`)
  return n
}

const rows = candidates.map((c, idx) => {
  const name = String(c.name || c.direction || `候选 ${idx + 1}`)
  const L = validateScore(name, 'L', c.L, true)
  const V = validateScore(name, 'V', c.V, false)
  const T = validateScore(name, 'T', c.T, false)
  const R = validateScore(name, 'R', c.R, false)
  const N = validateScore(name, 'N', c.N, false)
  let total
  let normalized
  if (L === null) {
    total = (WEIGHTS.V * V + WEIGHTS.T * T + WEIGHTS.R * R + WEIGHTS.N * N) / 0.70
    normalized = true
  } else {
    total = WEIGHTS.L * L + WEIGHTS.V * V + WEIGHTS.T * T + WEIGHTS.R * R + WEIGHTS.N * N
    normalized = false
  }
  return {
    name,
    signal: c.signal || (L === null ? '无日志依据（日志复盘跳过）' : '未填写'),
    L, V, T, R, N,
    total: Math.round(total * 100) / 100,
    normalized,
    risk: c.risk || '未填写',
    decision: c.decision || '待定',
    note: c.note || '',
  }
})

rows.sort((a, b) => b.total - a.total || (b.L ?? 0) - (a.L ?? 0) || b.R - a.R || a.name.localeCompare(b.name))

const header = ['方向', '日志信号/计数（或“无日志依据”）', 'L', 'V', 'T', 'R', 'N', '加权总分', '风险/权限', '决定']
const lines = [
  `| ${header.join(' | ')} |`,
  `|${header.map((_, i) => i === 2 || i === 3 || i === 4 || i === 5 || i === 6 || i === 7 ? '---:' : '---').join('|')}|`,
  ...rows.map(r => `| ${r.name} | ${r.signal} | ${r.L ?? 'N/A'} | ${r.V} | ${r.T} | ${r.R} | ${r.N} | ${r.total.toFixed(2)} | ${r.risk} | ${r.decision} |`),
]

process.stdout.write(JSON.stringify({ ok: true, formula: '0.30L+0.25V+0.20T+0.15R+0.10N（L=N/A 时按剩余 0.70 归一化）', rows, table: lines.join('\n') }, null, 2) + '\n')
