// 只读核验单个/全部告警需求证据，输出脱敏结论；不修改任何文件。
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs, WORKSPACE, LOG_HOME, shanghaiParts } from './_lib.mjs'
import { verifyRequirement } from './_evidence.mjs'

const args = parseArgs()
const now = args.now ? new Date(args.now) : new Date()
const workspace = args.workspace || WORKSPACE
const home = args.home || LOG_HOME
const stateFile = path.join(workspace, 'state.json')
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const list = (state.requirements?.next || []).filter(r => r.status !== 'done')
const targets = args.id ? list.filter(r => r.id === args.id || r.key === args.id) : list

if (args.id && !targets.length) {
  process.stdout.write(JSON.stringify({ ok: false, error: '未找到指定需求', id: args.id }, null, 2) + '\n')
  process.exitCode = 1
} else {
  const results = targets.map(r => verifyRequirement(r, { home, now }))
  process.stdout.write(JSON.stringify({ ok: true, checkedAt: shanghaiParts(now).iso, count: results.length, results }, null, 2) + '\n')
}
