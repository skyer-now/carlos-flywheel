// 发版窗口预检：时间、配额、prepared 就绪、仓库干净、HEAD 与已验证提交一致、版本一致性、
// 随机目标时间、发版说明/CHANGELOG 版本段落、prepared commit 存在、远端 main 是否领先；
// 另提供 --stability-test 重复运行测试、--self-test 用临时 git 夹具做负对照。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  parseArgs, readState, writeState, shanghaiParts, buildTodayPlan, rescheduleTodayPlan,
  addPlanSlot, parsePlanIso, readPureSubmitWindows, tomorrow,
} from './_lib.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const args = parseArgs()

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function gitIn(repo, cmdArgs, opts = {}) {
  const r = spawnSync('git', cmdArgs, { cwd: repo, encoding: 'utf8', windowsHide: true, ...opts })
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), signal: r.signal }
}

function statusIn(repo) {
  return spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8', windowsHide: true })
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}

function packageNameIn(repo) {
  try { return JSON.parse(readText(path.join(repo, 'package.json'))).name || null } catch { return null }
}

function hasVersionLine(text, version, { bracket = false } = {}) {
  if (!text || !version) return false
  const esc = escapeRegExp(version)
  const vRe = new RegExp(`(^|[^0-9.])v?${esc}([^0-9.]|$)`)
  const bracketRe = new RegExp(`\\[${esc}\\]`)
  return text.split(/\r?\n/).some((line) => {
    if (!/^#{1,3}\s/.test(line)) return false
    if (line.includes(`v${version}`)) return true
    if (bracket && bracketRe.test(line)) return true
    return vRe.test(line)
  })
}

function sentinelRunFor(state, date, node) {
  const direct = state.sentinel?.nodeRuns?.[date]?.[node]
  if (direct && direct.at) return direct
  const runs = state.daily?.[date]?.sentinelRuns || []
  return runs.slice().reverse().find(r => r.node === node && r.at) || null
}

function evaluatePreflight({ state, repo, now, windowKeyArg, online }) {
  const parts = shanghaiParts(now)
  const today = parts.date
  const windowKey = windowKeyArg || (parts.minutes >= 17 * 60 ? '1700' : '1100')
  const windowBase = { '1100': '11:00', '1700': '17:00' }[windowKey] || '11:00'

  // 状态行必须保留行首空格（" M file" 的 XY 前缀），不能对整段输出 trim。
  const statusGit = statusIn(repo)
  const headGit = gitIn(repo, ['rev-parse', 'HEAD'])
  const dirtyFiles = statusGit.stdout ? statusGit.stdout.split(/\r?\n/).filter(Boolean) : []
  const head = headGit.out
  const preparedCommit = state.prepared?.commit || ''
  const headMatches = Boolean(head && preparedCommit && (head === preparedCommit || head.startsWith(preparedCommit) || preparedCommit.startsWith(head.slice(0, 7))))

  const preparedCommitExists = Boolean(preparedCommit && gitIn(repo, ['cat-file', '-e', `${preparedCommit}^{commit}`]).code === 0)

  // 版本只向前：待发布版本若已存在同名 tag，不允许覆盖或移动，必须递增新 patch 版本。
  const preparedVersion = state.prepared?.version || ''
  const preparedTagName = preparedVersion ? `v${preparedVersion}` : ''
  let preparedTag = null
  if (preparedTagName) {
    const tagList = gitIn(repo, ['tag', '--list', preparedTagName])
    if (tagList.code === 0 && tagList.out) {
      const tagRev = gitIn(repo, ['rev-parse', `${preparedTagName}^{commit}`])
      preparedTag = { name: preparedTagName, commit: tagRev.out || null, matchesHead: Boolean(tagRev.out && head && tagRev.out === head) }
    }
  }

  // 假脏提示：工作区只有换行符差异（CRLF/LF）时，列出可安全 checkout 恢复的已跟踪文件。
  const crlfOnlyFiles = []
  for (const line of dirtyFiles) {
    if (line.startsWith('??')) continue
    let rel = line.slice(3)
    if (rel.includes(' -> ')) rel = rel.split(' -> ').pop()
    if (rel.startsWith('"') && rel.endsWith('"')) rel = rel.slice(1, -1)
    if (!rel) continue
    const quiet = gitIn(repo, ['diff', '--quiet', '--ignore-cr-at-eol', 'HEAD', '--', rel])
    if (quiet.code === 0) crlfOnlyFiles.push(rel)
  }

  // 发版说明 / CHANGELOG 必须已有当前 prepared 版本的段落，避免发布后才发现说明缺失。
  const releaseNotesVersioned = hasVersionLine(readText(path.join(repo, 'RELEASE_NOTES.md')), preparedVersion)
  const changelogVersioned = hasVersionLine(readText(path.join(repo, 'CHANGELOG.md')), preparedVersion, { bracket: true })

  // 本地 origin/main 若领先于 HEAD，直接 push 会被非快进拒绝；先同步/合并再发版。
  let remoteMainAhead = 0
  let originMainRefExists = false
  const originRef = gitIn(repo, ['rev-parse', '--verify', 'refs/remotes/origin/main'])
  if (originRef.code === 0) {
    originMainRefExists = true
    const count = gitIn(repo, ['rev-list', '--count', 'HEAD..refs/remotes/origin/main'])
    if (count.code === 0) remoteMainAhead = Number(count.out) || 0
  }

  const releasesToday = (state.daily?.[today]?.releases || [])
  const quotaOk = releasesToday.length < (state.daily_target || 2)
  const cutoffOk = parts.minutes <= 22 * 60
  const active = state.status === 'active'
  const preparedReady = state.prepared?.status === 'ready'
  const pendingPlanScan = state.pendingPlanScan?.nodes?.[today]?.[windowKey] || null
  const pendingPlanScanRecorded = Boolean(pendingPlanScan && pendingPlanScan.at)
  const pendingPlanScanUnavailable = Boolean(pendingPlanScan && pendingPlanScan.ok === false)
  const pendingPlanScanUnreviewed = Number(pendingPlanScan?.newCandidateCount || 0)
  const sentinelRun = sentinelRunFor(state, today, windowKey)
  const sentinelRunRecorded = Boolean(sentinelRun && sentinelRun.at)
  const nextVersionCandidates = (state.nextVersionPlan?.candidates || []).filter(c => c.status !== 'done')
  const nextVersionP1Pending = nextVersionCandidates.length

  const parity = spawnSync(process.execPath, [path.join(repo, 'scripts/sync-version.mjs'), '--check'], { cwd: repo, encoding: 'utf8', windowsHide: true })
  const versionAligned = parity.status === 0

  const jitter = state.releaseJitter?.date === today ? state.releaseJitter.windows?.[windowKey] : null
  const todayPlan = state.todayPlan?.date === today ? state.todayPlan : null
  const planSlot = todayPlan?.slots?.find((s) => s.kind === 'release' && (s.windowKey === windowKey || s.id === `release-${windowKey}`)) || null
  let targetIso = jitter?.targetIso || null
  let targetSource = 'releaseJitter'
  let planDeferred = false
  let planMoved = false
  let planAfterCutoff = false
  if (planSlot) {
    targetSource = 'todayPlan'
    if (['deferred', 'cancelled'].includes(planSlot.status)) {
      planDeferred = true
      targetIso = null
    } else {
      targetIso = planSlot.startAt || planSlot.targetIso || null
      planMoved = (Array.isArray(planSlot.movedFrom) && planSlot.movedFrom.length > 0)
        || Boolean(planSlot.baselineIso && planSlot.startAt && Date.parse(planSlot.startAt) > Date.parse(planSlot.baselineIso))
    }
  }
  const jitterReady = Boolean(targetIso) || planDeferred
  let waiting = false
  let waitSeconds = 0
  let lateMinutes = 0
  if (targetIso) {
    const targetMs = Date.parse(targetIso)
    const targetParts = shanghaiParts(new Date(targetMs))
    if (targetParts.minutes > 22 * 60) planAfterCutoff = true
    const diff = targetMs - now.getTime()
    if (diff > 0) { waiting = true; waitSeconds = Math.ceil(diff / 1000) }
    else lateMinutes = Math.floor(-diff / 60000)
  }

  // 在线检查（默认关闭，保持离线优先；--online 时检查远端同名 tag 与 npm 是否已发布该版本）。
  let remoteTag = null
  let remoteReachable = false
  let remoteError = null
  let npmPublished = false
  let npmReachable = false
  let npmError = null
  if (online && preparedVersion) {
    const ls = gitIn(repo, ['ls-remote', '--tags', 'origin', `refs/tags/${preparedTagName}`], { timeout: 20000 })
    if (ls.code === 0) {
      remoteReachable = true
      const line = ls.out.split(/\r?\n/).find(Boolean)
      if (line) remoteTag = line.split(/\s+/)[0] || null
    } else remoteError = (ls.err || 'git ls-remote 失败').slice(0, 200)

    const npmName = args.npmPackage || process.env.CARLOS_FLYWHEEL_NPM_PACKAGE || packageNameIn(repo)
    const npm = npmName ? spawnSync('npm', ['view', `${npmName}@${preparedVersion}`, 'version'], {
      cwd: repo, encoding: 'utf8', shell: true, timeout: 20000, windowsHide: true,
    }) : { status: null, stdout: '', stderr: '缺少 npm 包名' }
    const out = (npm.stdout || '').trim()
    const err = (npm.stderr || '').trim()
    if (npm.status === 0 && out) {
      npmReachable = true
      npmPublished = out.split(/\s+/).includes(preparedVersion)
    } else if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN/i.test(err) || npm.status === null) {
      npmError = (err || 'npm view 超时/失败').slice(0, 200)
    } else {
      npmReachable = true // 404 / 未发布
    }
  }

  const blockers = []
  const warnings = []
  if (!active) blockers.push('status_not_active')
  if (!quotaOk) blockers.push('daily_quota_reached')
  if (!cutoffOk) blockers.push('after_22_00_cutoff')
  if (!preparedReady) blockers.push('prepared_not_ready')
  if (!jitterReady) blockers.push('jitter_plan_missing')
  if (planDeferred) blockers.push('plan_slot_deferred')
  if (planAfterCutoff) blockers.push('plan_slot_after_cutoff')
  if (dirtyFiles.length) blockers.push('workspace_dirty')
  if (!headMatches) blockers.push('head_mismatch_prepared_commit')
  if (!preparedCommitExists) blockers.push('prepared_commit_missing')
  if (preparedTag) blockers.push('prepared_version_tag_exists')
  if (online && remoteTag) blockers.push('prepared_version_tag_exists_remote')
  if (online && npmPublished) blockers.push('npm_version_already_published')
  if (remoteMainAhead > 0) blockers.push('remote_main_ahead')
  if (!releaseNotesVersioned) blockers.push('release_notes_missing')
  if (!changelogVersioned) blockers.push('changelog_missing')
  if (!versionAligned) blockers.push('version_not_aligned')
  if (!pendingPlanScanRecorded) blockers.push('pending_plan_scan_missing')
  else if (pendingPlanScanUnavailable) warnings.push('pending_plan_scan_unavailable')
  if (pendingPlanScanRecorded && !pendingPlanScanUnavailable && pendingPlanScanUnreviewed > 0) blockers.push('pending_plan_unreviewed')
  if (!sentinelRunRecorded) blockers.push('sentinel_run_missing')
  if (nextVersionP1Pending > 0) warnings.push('next_version_p1_pending')
  if (crlfOnlyFiles.length) warnings.push('workspace_dirty_crlf_only')
  if (!originMainRefExists) warnings.push('origin_main_ref_missing')
  if (online && preparedVersion && !remoteReachable) warnings.push('remote_check_unavailable')
  if (online && preparedVersion && npmError) warnings.push('npm_check_unavailable')
  if (planMoved && !planDeferred) warnings.push('plan_moved')
  if (waiting) {
    const targetLabel = shanghaiParts(new Date(Date.parse(targetIso))).time
    warnings.push(`wait_until_${targetLabel}`)
  }
  if (lateMinutes > 0) warnings.push(`triggered_late_${lateMinutes}min`)

  const ok = blockers.length === 0
  return {
    ok,
    date: today,
    time: parts.time,
    window: windowKey,
    windowBase,
    blockers,
    warnings,
    checks: {
      active, quotaOk, cutoffOk, preparedReady, jitterReady, workspaceClean: dirtyFiles.length === 0,
      planSlotDeferred: !planDeferred, planSlotAfterCutoff: !planAfterCutoff,
      headMatchesPrepared: headMatches, preparedCommitExists, preparedVersionTagFree: !preparedTag,
      preparedVersionTagFreeRemote: !(online && remoteTag), npmVersionFree: !(online && npmPublished),
      remoteMainAhead: remoteMainAhead === 0, releaseNotesVersioned, changelogVersioned, versionAligned,
      pendingPlanScanRecorded,
      pendingPlanScanClean: pendingPlanScanRecorded && !pendingPlanScanUnavailable && pendingPlanScanUnreviewed === 0,
      sentinelRunRecorded,
    },
    dirtyFiles,
    crlfOnlyFiles,
    preparedTag,
    remoteTag: online ? remoteTag : null,
    remoteMainAheadCount: remoteMainAhead,
    online: online ? {
      requested: true,
      remoteReachable, remoteTag, remoteError,
      npmReachable, npmVersionPublished: npmPublished, npmError,
    } : { requested: false },
    head,
    prepared: state.prepared ? { status: state.prepared.status, version: state.prepared.version, commit: state.prepared.commit, direction: state.prepared.direction } : null,
    dailyReleases: releasesToday,
    pendingPlanScan: pendingPlanScan ? {
      at: pendingPlanScan.at, node: pendingPlanScan.node || windowKey, ok: pendingPlanScan.ok !== false,
      candidateCount: pendingPlanScan.candidateCount || 0, newCandidateCount: pendingPlanScanUnreviewed,
      reportFile: pendingPlanScan.reportFile || null,
    } : null,
    sentinelRun: sentinelRunRecorded ? {
      at: sentinelRun.at, node: sentinelRun.node || windowKey, newLines: sentinelRun.newLines || 0,
      alertCount: sentinelRun.alertCount || 0, p0Count: sentinelRun.p0Count || 0, p1Count: sentinelRun.p1Count || 0,
      reportFile: sentinelRun.reportFile || null,
    } : null,
    nextVersionPlan: state.nextVersionPlan ? {
      version: state.nextVersionPlan.version || null,
      targetDate: state.nextVersionPlan.targetDate || null,
      targetNode: state.nextVersionPlan.targetNode || null,
      releaseWindow: state.nextVersionPlan.releaseWindow || null,
      pendingP1: nextVersionP1Pending,
    } : null,
    jitter: (jitter || planSlot) ? {
      base: jitter?.base || windowBase,
      offsetMinutes: jitter?.offsetMinutes ?? null,
      target: targetIso ? shanghaiParts(new Date(Date.parse(targetIso))).time : (jitter?.target || null),
      targetIso,
      waiting, waitSeconds, lateMinutes,
      source: targetSource,
      planRevision: todayPlan?.revision ?? null,
      planSlotId: planSlot?.id || null,
      planStatus: planSlot?.status || null,
      movedFrom: planSlot?.movedFrom || [],
    } : null,
  }
}

function runStability() {
  const state = readState(typeof args.state === 'string' ? args.state : undefined)
  const repo = args.repo || state.repo
  const testRel = typeof args['stability-test'] === 'string' ? args['stability-test'] : ''
  if (!testRel) {
    process.stderr.write('缺少 --stability-test <相对仓库根的测试文件>\n')
    process.exit(2)
  }
  const repoAbs = path.resolve(repo)
  const testAbs = path.resolve(repoAbs, testRel)
  if (!(testAbs === repoAbs || testAbs.startsWith(repoAbs + path.sep))) {
    process.stderr.write('--stability-test 必须是仓库内路径\n')
    process.exit(2)
  }
  if (!fs.existsSync(testAbs)) {
    process.stderr.write(`测试文件不存在：${testRel}\n`)
    process.exit(2)
  }
  const runs = Math.max(1, Math.min(20, Number(args['stability-runs'] || 3)))
  const timeoutMs = Math.max(1000, Number(args['stability-timeout'] || 120000))
  const results = []
  let failed = 0
  for (let i = 1; i <= runs; i++) {
    const start = Date.now()
    const r = spawnSync(process.execPath, ['--test', testAbs], {
      cwd: repoAbs, encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
    })
    const durationMs = Date.now() - start
    const ok = r.status === 0 && !r.error
    if (!ok) failed++
    const tail = ok ? '' : ((r.stderr || r.stdout || r.error?.message || '').trim().slice(-2000))
    results.push({ run: i, ok, code: r.status, signal: r.signal || null, durationMs, ...(tail ? { errorTail: tail } : {}) })
    process.stderr.write(`stability ${i}/${runs}: ${ok ? 'PASS' : 'FAIL'} (${durationMs}ms)\n`)
  }
  const out = { ok: failed === 0, test: testRel, runs, passed: runs - failed, failed, results }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
  if (!out.ok) process.exitCode = 1
}

function runSelfTest() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'carlos-flow-preflight-selftest-'))
  const version = '9.9.9'
  const nowIso = '2026-12-27T09:00:00+08:00'
  const cases = []
  let allOk = true
  const runGit = (repo, gitArgs) => spawnSync('git', gitArgs, { cwd: repo, encoding: 'utf8', windowsHide: true })
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }

  function createFixture(name, { notesVersion = version, changelogVersion = version, todayPlan = null, pureSubmitWindows = null } = {}) {
    const root = path.join(base, name)
    const repo = path.join(root, 'repo')
    fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true })
    write(path.join(repo, 'scripts', 'sync-version.mjs'), 'process.exit(0)\n')
    write(path.join(repo, 'RELEASE_NOTES.md'), `# Carlos Flow v${notesVersion} 发布说明\n\n- selftest\n`)
    write(path.join(repo, 'CHANGELOG.md'), `## [${changelogVersion}] - 2026-12-27\n\n- selftest\n`)
    write(path.join(repo, 'a.txt'), 'line1\nline2\n')
    runGit(repo, ['init', '-b', 'main'])
    runGit(repo, ['config', 'user.email', 'selftest@example.invalid'])
    runGit(repo, ['config', 'user.name', 'selftest'])
    runGit(repo, ['config', 'core.autocrlf', 'false'])
    runGit(repo, ['add', '-A'])
    runGit(repo, ['commit', '-m', 'init'])
    const head = runGit(repo, ['rev-parse', 'HEAD']).stdout.trim()
    const stateFile = path.join(root, 'state.json')
    const state = {
      status: 'active',
      repo,
      daily_target: 2,
      current_version: '9.9.8',
      prepared: { status: 'ready', version, commit: head, direction: 'selftest' },
      daily: { '2026-12-27': { releases: [] } },
      releaseJitter: {
        date: '2026-12-27',
        windows: { '1100': { base: '11:00', offsetMinutes: 0, target: '11:00', targetIso: '2026-12-27T11:00:00+08:00' } },
      },
      pendingPlanScan: {
        nodes: { '2026-12-27': { '1100': { at: '2026-12-27T08:30:00+08:00', ok: true, node: '1100', candidateCount: 0, newCandidateCount: 0 } } },
      },
      sentinel: {
        nodeRuns: { '2026-12-27': { '1100': { at: '2026-12-27T08:30:00+08:00', node: '1100', newLines: 0, alertCount: 0, p0Count: 0, p1Count: 0, reportFile: null } } },
      },
      ...(todayPlan ? { todayPlan } : {}),
      ...(pureSubmitWindows ? { pureSubmitWindows } : {}),
    }
    write(stateFile, JSON.stringify(state, null, 2))
    return { root, repo, stateFile, head, state }
  }

  function runPreflight(fx) {
    const r = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--repo', fx.repo, '--window', '1100', '--now', nowIso], {
      encoding: 'utf8', windowsHide: true,
    })
    let out = null
    try { out = JSON.parse(r.stdout || '{}') } catch { out = { parseError: true, stdout: (r.stdout || '').slice(0, 500), stderr: (r.stderr || '').slice(0, 500) } }
    return out
  }

  function check(name, fx, expect) {
    const out = runPreflight(fx)
    const blockers = out.blockers || []
    const warnings = out.warnings || []
    const ok = expect.blockers.every(b => blockers.includes(b))
      && (expect.blockersAbsent || []).every(b => !blockers.includes(b))
      && (expect.warnings || []).every(w => warnings.includes(w))
      && (expect.warningsAbsent || []).every(w => !warnings.includes(w))
      && (expect.crlfFiles || []).every(f => (out.crlfOnlyFiles || []).includes(f))
      && (expect.crlfFilesAbsent || []).every(f => !(out.crlfOnlyFiles || []).includes(f))
      && (expect.checks || []).every(c => out.checks?.[c.key] === c.value)
      && (expect.jitterSource === undefined || out.jitter?.source === expect.jitterSource)
      && (expect.jitterTarget === undefined || out.jitter?.target === expect.jitterTarget)
      && (expect.ok === undefined || out.ok === expect.ok)
    if (!ok) allOk = false
    cases.push({ name, ok, expected: expect, actual: { ok: out.ok, blockers, warnings, crlfOnlyFiles: out.crlfOnlyFiles || [], checks: out.checks || null } })
  }

  try {
    // 1. 基线：无阻塞。
    {
      const fx = createFixture('baseline')
      check('baseline-clean', fx, { ok: true, blockers: [] })
    }
    // 2. 本地同名 tag 已存在：阻断，强制版本只向前。
    {
      const fx = createFixture('tag-conflict')
      runGit(fx.repo, ['tag', `v${version}`])
      check('tag-conflict', fx, { blockers: ['prepared_version_tag_exists'], checks: [{ key: 'preparedVersionTagFree', value: false }] })
    }
    // 3. 纯 CRLF 假脏：workspace_dirty 仍阻断，同时给出 crlfOnlyFiles 提示。
    {
      const fx = createFixture('crlf-only')
      write(path.join(fx.repo, 'a.txt'), 'line1\r\nline2\r\n')
      check('crlf-fake-dirty', fx, { blockers: ['workspace_dirty'], warnings: ['workspace_dirty_crlf_only'], crlfFiles: ['a.txt'] })
    }
    // 4. 真实内容改动不会被误判为假脏。
    {
      const fx = createFixture('real-dirty')
      write(path.join(fx.repo, 'a.txt'), 'line1\nchanged\n')
      check('real-dirty-not-crlf', fx, { blockers: ['workspace_dirty'], crlfFilesAbsent: ['a.txt'], warningsAbsent: ['workspace_dirty_crlf_only'] })
    }
    // 5. 发版说明缺少当前版本段落。
    {
      const fx = createFixture('notes-missing', { notesVersion: '9.9.8' })
      check('release-notes-missing', fx, { blockers: ['release_notes_missing'], checks: [{ key: 'releaseNotesVersioned', value: false }] })
    }
    // 6. CHANGELOG 缺少当前版本段落。
    {
      const fx = createFixture('changelog-missing', { changelogVersion: '9.9.8' })
      check('changelog-missing', fx, { blockers: ['changelog_missing'], checks: [{ key: 'changelogVersioned', value: false }] })
    }
    // 7. prepared.commit 不存在于仓库。
    {
      const fx = createFixture('commit-missing')
      const state = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      state.prepared.commit = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
      write(fx.stateFile, JSON.stringify(state, null, 2))
      check('prepared-commit-missing', fx, { blockers: ['prepared_commit_missing', 'head_mismatch_prepared_commit'], checks: [{ key: 'preparedCommitExists', value: false }] })
    }
    // 8. 本地 origin/main 领先于 HEAD：push 会被拒。
    {
      const fx = createFixture('remote-ahead')
      runGit(fx.repo, ['checkout', '-b', 'ahead'])
      write(path.join(fx.repo, 'a.txt'), 'line1\nremote ahead\n')
      runGit(fx.repo, ['add', 'a.txt'])
      runGit(fx.repo, ['commit', '-m', 'ahead'])
      const aheadSha = runGit(fx.repo, ['rev-parse', 'HEAD']).stdout.trim()
      runGit(fx.repo, ['update-ref', 'refs/remotes/origin/main', aheadSha])
      runGit(fx.repo, ['checkout', 'main'])
      check('remote-main-ahead', fx, { blockers: ['remote_main_ahead'], checks: [{ key: 'remoteMainAhead', value: false }] })
    }
    // 9. 版本未对齐：sync-version --check 非 0。
    {
      const fx = createFixture('version-drift')
      write(path.join(fx.repo, 'scripts', 'sync-version.mjs'), 'process.exit(1)\n')
      check('version-not-aligned', fx, { blockers: ['version_not_aligned'], checks: [{ key: 'versionAligned', value: false }] })
    }

    const makePlan = () => ({
      date: '2026-12-27', revision: 1, createdAt: nowIso, updatedAt: nowIso, dailyTarget: 2,
      slots: [
        {
          id: 'release-1100', kind: 'release', windowKey: '1100', title: '11:00 发版窗口',
          startAt: '2026-12-27T11:00:00+08:00', endAt: '2026-12-27T11:30:00+08:00',
          baselineIso: '2026-12-27T11:00:00+08:00', estimatedMinutes: 30,
          priority: 2, movable: true, fixed: false, deadline: '2026-12-27T22:00:00+08:00',
          status: 'planned', movedFrom: [], reason: null, deferredTo: null, source: 'releaseJitter',
        },
        {
          id: 'summary-2200', kind: 'summary', title: '22:00 当日收尾',
          startAt: '2026-12-27T22:00:00+08:00', endAt: '2026-12-27T22:30:00+08:00',
          baselineIso: '2026-12-27T22:00:00+08:00', estimatedMinutes: 30,
          priority: 1, movable: false, fixed: true, deadline: '2026-12-27T22:00:00+08:00',
          status: 'planned', movedFrom: [], reason: null, deferredTo: null, source: 'mechanism',
        },
      ],
      events: [],
    })

    // 10. 今日计划中发版时段被推迟：预检以计划时段为准并给出 plan_moved 提示。
    {
      const plan = makePlan()
      plan.revision = 2
      const slot = plan.slots[0]
      slot.movedFrom = ['2026-12-27T11:00:00+08:00']
      slot.startAt = '2026-12-27T11:30:00+08:00'
      slot.endAt = '2026-12-27T12:00:00+08:00'
      plan.events = [{ at: nowIso, type: 'moved', slotId: 'release-1100', from: '2026-12-27T11:00:00+08:00', to: slot.startAt, reason: 'rescheduled' }]
      const fx = createFixture('today-plan-moved', { todayPlan: plan, pureSubmitWindows: { '2026-12-27': [] } })
      check('today-plan-moved', fx, {
        ok: true, blockers: [], warnings: ['plan_moved', 'wait_until_11:30'],
        jitterSource: 'todayPlan', jitterTarget: '11:30', checks: [{ key: 'planSlotDeferred', value: true }],
      })
    }

    // 11. 今日计划中发版时段被延后/取消：预检输出 plan_slot_deferred 阻断。
    {
      const plan = makePlan()
      plan.revision = 2
      const slot = plan.slots[0]
      slot.status = 'deferred'
      slot.deferredTo = '2026-12-28'
      slot.reason = 'cutoff'
      const fx = createFixture('today-plan-deferred', { todayPlan: plan, pureSubmitWindows: { '2026-12-27': [] } })
      check('today-plan-deferred', fx, {
        ok: false, blockers: ['plan_slot_deferred'], blockersAbsent: ['jitter_plan_missing'],
        warningsAbsent: ['plan_moved'], jitterSource: 'todayPlan', checks: [{ key: 'planSlotDeferred', value: false }],
      })
    }

    // 12. 重排器硬约束：临时占用把发版推后，额外要求按优先级插入，记录 movedFrom 与 revision。
    {
      const fx = createFixture('plan-reschedule', { todayPlan: makePlan(), pureSubmitWindows: { '2026-12-27': [] } })
      const r1 = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-temp', '--title', '临时占用', '--start', '11:00', '--end', '12:00', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out1 = JSON.parse(r1.stdout || '{}')
      const st1 = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const rel1 = st1.todayPlan.slots.find((s) => s.id === 'release-1100')
      const tmp1 = st1.todayPlan.slots.find((s) => s.kind === 'temp')
      const ok1 = out1.ok === true
        && rel1.startAt === '2026-12-27T12:05:00+08:00'
        && rel1.movedFrom.includes('2026-12-27T11:00:00+08:00')
        && st1.todayPlan.revision > 1
        && Boolean(tmp1 && tmp1.fixed === true)
        && Date.parse(rel1.startAt) >= Date.parse(tmp1.endAt) + 5 * 60000
        && Date.parse(rel1.startAt) >= Date.parse(rel1.baselineIso)
      if (!ok1) allOk = false
      cases.push({ name: 'plan-reschedule-temp', ok: ok1, expected: { releaseAt: '2026-12-27T12:05:00+08:00' }, actual: { releaseAt: rel1.startAt, movedFrom: rel1.movedFrom, revision: st1.todayPlan.revision, temp: tmp1 ? { startAt: tmp1.startAt, endAt: tmp1.endAt } : null } })

      const r2 = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-request', '--title', '额外要求', '--minutes', '60', '--priority', '1', '--now', '2026-12-27T11:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out2 = JSON.parse(r2.stdout || '{}')
      const st2 = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const rel2 = st2.todayPlan.slots.find((s) => s.id === 'release-1100')
      const req2 = st2.todayPlan.slots.find((s) => s.kind === 'user-request')
      const ok2 = out2.ok === true && Boolean(req2)
        && rel2.startAt === '2026-12-27T13:10:00+08:00'
        && req2.startAt === '2026-12-27T12:05:00+08:00'
        && Date.parse(rel2.startAt) >= Date.parse(req2.endAt) + 5 * 60000
      if (!ok2) allOk = false
      cases.push({ name: 'plan-reschedule-priority', ok: ok2, expected: { releaseAt: '2026-12-27T13:10:00+08:00', requestAt: '2026-12-27T12:05:00+08:00' }, actual: { releaseAt: rel2.startAt, requestAt: req2?.startAt || null } })
    }

    // 13. 与专版提交窗口至少间隔 1 小时：冲突时发版后移。
    {
      const fx = createFixture('plan-pure-separation', { todayPlan: makePlan(), pureSubmitWindows: { '2026-12-27': ['2026-12-27T13:00:00+08:00'] } })
      const r = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-temp', '--title', '临时占用', '--start', '11:00', '--end', '12:00', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out = JSON.parse(r.stdout || '{}')
      const st = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const rel = st.todayPlan.slots.find((s) => s.id === 'release-1100')
      const ok = out.ok === true && rel.startAt === '2026-12-27T14:00:00+08:00'
      if (!ok) allOk = false
      cases.push({ name: 'plan-pure-separation', ok, expected: { releaseAt: '2026-12-27T14:00:00+08:00' }, actual: { releaseAt: rel.startAt, movedFrom: rel.movedFrom } })
    }

    // 14. 已完成时段不被重排。
    {
      const plan = makePlan()
      plan.slots[0].status = 'done'
      const fx = createFixture('plan-frozen-done', { todayPlan: plan, pureSubmitWindows: { '2026-12-27': [] } })
      const r = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-temp', '--title', '临时占用', '--start', '11:00', '--end', '12:00', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out = JSON.parse(r.stdout || '{}')
      const st = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const rel = st.todayPlan.slots.find((s) => s.id === 'release-1100')
      const ok = out.ok === true && rel.startAt === '2026-12-27T11:00:00+08:00' && rel.status === 'done' && (rel.movedFrom || []).length === 0
      if (!ok) allOk = false
      cases.push({ name: 'plan-frozen-done', ok, expected: { releaseAt: '2026-12-27T11:00:00+08:00' }, actual: { releaseAt: rel.startAt, status: rel.status } })
    }

    // 16. 每日配额硬约束：第 3 个发版时段自动延后（reason=quota），保留最早的 2 个。
    {
      const plan = makePlan()
      plan.slots.push({
        id: 'release-1200', kind: 'release', windowKey: '1200', title: '12:00 发版窗口',
        startAt: '2026-12-27T12:00:00+08:00', endAt: '2026-12-27T12:30:00+08:00',
        baselineIso: '2026-12-27T12:00:00+08:00', estimatedMinutes: 30,
        priority: 2, movable: true, fixed: false, deadline: '2026-12-27T22:00:00+08:00',
        status: 'planned', movedFrom: [], reason: null, deferredTo: null, source: 'manual',
      })
      plan.slots.push({
        id: 'release-1300', kind: 'release', windowKey: '1300', title: '13:00 发版窗口',
        startAt: '2026-12-27T13:00:00+08:00', endAt: '2026-12-27T13:30:00+08:00',
        baselineIso: '2026-12-27T13:00:00+08:00', estimatedMinutes: 30,
        priority: 2, movable: true, fixed: false, deadline: '2026-12-27T22:00:00+08:00',
        status: 'planned', movedFrom: [], reason: null, deferredTo: null, source: 'manual',
      })
      const fx = createFixture('plan-quota-defer', { todayPlan: plan, pureSubmitWindows: { '2026-12-27': [] } })
      const r = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-reschedule', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out = JSON.parse(r.stdout || '{}')
      const st = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const rels = st.todayPlan.slots.filter((s) => s.kind === 'release')
      const live = rels.filter((s) => s.status !== 'deferred')
      const extra = rels.find((s) => s.id === 'release-1300')
      const ok = out.ok === true && live.length === 2
        && extra?.status === 'deferred' && extra?.reason === 'quota' && extra?.deferredTo === '2026-12-28'
        && rels.filter((s) => s.status === 'deferred' && s.reason === 'quota').length === 1
      if (!ok) allOk = false
      cases.push({ name: 'plan-quota-defer', ok, expected: { liveReleases: 2, deferred: 'release-1300', reason: 'quota' }, actual: { live: live.map((s) => s.id), extra: extra ? { status: extra.status, reason: extra.reason, deferredTo: extra.deferredTo } : null } })
    }

    // 17. deadline 硬约束：额外要求在截止前无法排入时延后（reason=deadline），不静默丢弃。
    {
      const fx = createFixture('plan-deadline-defer', { todayPlan: makePlan(), pureSubmitWindows: { '2026-12-27': [] } })
      spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-temp', '--title', '临时占用', '--start', '09:00', '--end', '11:00', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const r = spawnSync(process.execPath, [SCRIPT, '--state', fx.stateFile, '--plan-add-request', '--title', '额外要求', '--minutes', '60', '--priority', '3', '--deadline', '11:30', '--now', '2026-12-27T09:00:00+08:00'], { encoding: 'utf8', windowsHide: true })
      const out = JSON.parse(r.stdout || '{}')
      const st = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      const req = st.todayPlan.slots.find((s) => s.kind === 'user-request')
      const ok = out.ok === true && req?.status === 'deferred' && req?.reason === 'deadline' && req?.deferredTo === '2026-12-28'
      if (!ok) allOk = false
      cases.push({ name: 'plan-deadline-defer', ok, expected: { status: 'deferred', reason: 'deadline', deferredTo: '2026-12-28' }, actual: req ? { status: req.status, reason: req.reason, deferredTo: req.deferredTo } : null })
    }
    // 18. 哨兵节点记录缺失：发版预检阻断（强制每个节点前运行哨兵）。
    {
      const fx = createFixture('sentinel-missing')
      const state = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8'))
      delete state.sentinel
      write(fx.stateFile, JSON.stringify(state, null, 2))
      check('sentinel-missing', fx, { blockers: ['sentinel_run_missing'], checks: [{ key: 'sentinelRunRecorded', value: false }] })
    }
  } finally {
    try { fs.rmSync(base, { recursive: true, force: true }) } catch { /* 临时目录清理失败不影响结果 */ }
  }

  const out = { ok: allOk, cases, total: cases.length, passed: cases.filter(c => c.ok).length }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
  if (!allOk) process.exitCode = 1
}

function runPlanCli() {
  const stateFile = typeof args.state === 'string' ? args.state : undefined
  const state = readState(stateFile)
  const now = args.now ? new Date(args.now) : new Date()
  const date = typeof args.date === 'string' ? args.date : shanghaiParts(now).date
  const dry = Boolean(args.dryRun)
  const save = () => { if (!dry) writeState(state, stateFile) }
  const pureWindows = readPureSubmitWindows(date, { state })
  const emit = (payload) => { process.stdout.write(JSON.stringify(payload, null, 2) + '\n') }
  const needPlan = () => {
    if (!state.todayPlan || state.todayPlan.date !== date) throw new Error('今日计划不存在，请先执行 --plan-init')
    return state.todayPlan
  }
  const findSlot = (id) => {
    const plan = needPlan()
    const slot = plan.slots.find((s) => s.id === id)
    if (!slot) throw new Error(`未找到计划时段：${id}`)
    return { plan, slot }
  }
  try {
    if (args['plan-init']) {
      state.todayPlan = buildTodayPlan({ date, state, now })
      save()
      emit({ ok: true, dryRun: dry, plan: state.todayPlan })
    } else if (args['plan-show']) {
      emit({ ok: true, plan: state.todayPlan || null })
    } else if (args['plan-add-temp']) {
      const plan = needPlan()
      const startAt = parsePlanIso(args.start || shanghaiParts(now).time, date)
      if (!startAt) throw new Error('缺少有效的 --start（HH:MM 或 ISO）')
      const minutes = Math.max(5, Number(args.minutes || 60))
      const endAt = args.end ? parsePlanIso(args.end, date) : shanghaiParts(new Date(Date.parse(startAt) + minutes * 60000)).iso
      const out = addPlanSlot(plan, {
        id: typeof args.id === 'string' ? args.id : `temp-${Date.now()}`,
        kind: args.busy ? 'busy' : 'temp', title: typeof args.title === 'string' ? args.title : '临时占用',
        startAt, endAt, estimatedMinutes: Math.max(5, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60000)),
        priority: Number(args.priority || 1), fixed: true, source: 'temp-schedule',
      }, { now, pureWindows, dailyTarget: state.daily_target })
      state.todayPlan = out.plan
      save()
      emit({ ok: true, dryRun: dry, plan: out.plan, changes: out.changes })
    } else if (args['plan-add-request']) {
      const plan = needPlan()
      const startAt = args.start ? parsePlanIso(args.start, date) : shanghaiParts(now).iso
      if (!startAt) throw new Error('缺少有效的 --start（HH:MM 或 ISO）')
      const minutes = Math.max(5, Number(args.minutes || 30))
      const out = addPlanSlot(plan, {
        id: typeof args.id === 'string' ? args.id : `request-${Date.now()}`,
        kind: 'user-request', title: typeof args.title === 'string' ? args.title : '额外要求',
        startAt, estimatedMinutes: minutes, priority: Number(args.priority || 3),
        deadline: typeof args.deadline === 'string' ? args.deadline : null,
        fixed: false, source: 'user-request',
      }, { now, pureWindows, dailyTarget: state.daily_target })
      state.todayPlan = out.plan
      save()
      emit({ ok: true, dryRun: dry, plan: out.plan, changes: out.changes })
    } else if (args['plan-reschedule']) {
      const plan = needPlan()
      const out = rescheduleTodayPlan(plan, { now, pureWindows, dailyTarget: state.daily_target })
      state.todayPlan = out.plan
      save()
      emit({ ok: true, dryRun: dry, plan: out.plan, changes: out.changes })
    } else if (args['plan-move']) {
      const { plan, slot } = findSlot(String(args.slot || ''))
      const startAt = parsePlanIso(args.start, date)
      if (!startAt) throw new Error('缺少有效的 --start（HH:MM 或 ISO）')
      if (['done', 'in_progress', 'deferred', 'cancelled'].includes(slot.status) || slot.fixed || slot.movable === false) {
        throw new Error(`时段不可移动：${slot.id}（status=${slot.status} fixed=${Boolean(slot.fixed)}）`)
      }
      const duration = Math.max(5 * 60000, Date.parse(slot.endAt) - Date.parse(slot.startAt))
      const oldIso = slot.startAt
      slot.movedFrom = Array.isArray(slot.movedFrom) ? slot.movedFrom : []
      if (slot.movedFrom[slot.movedFrom.length - 1] !== oldIso) slot.movedFrom.push(oldIso)
      slot.startAt = startAt
      slot.endAt = shanghaiParts(new Date(Date.parse(startAt) + duration)).iso
      slot.reason = 'manual-move'
      plan.revision = (plan.revision || 1) + 1
      plan.updatedAt = shanghaiParts(now).iso
      plan.events = [...(plan.events || []), { at: shanghaiParts(now).iso, type: 'moved', slotId: slot.id, from: oldIso, to: startAt, reason: 'manual-move' }].slice(-300)
      const out = rescheduleTodayPlan(plan, { now, pureWindows, dailyTarget: state.daily_target })
      state.todayPlan = out.plan
      save()
      emit({ ok: true, dryRun: dry, plan: out.plan, changes: out.changes })
    } else if (args['plan-defer']) {
      const { plan, slot } = findSlot(String(args.slot || ''))
      if (['done', 'in_progress'].includes(slot.status)) throw new Error(`已完成/进行中时段不可延后：${slot.id}`)
      slot.status = 'deferred'
      slot.deferredTo = typeof args.to === 'string' ? args.to : tomorrow(date)
      slot.reason = typeof args.reason === 'string' ? args.reason : 'manual'
      plan.revision = (plan.revision || 1) + 1
      plan.updatedAt = shanghaiParts(now).iso
      plan.events = [...(plan.events || []), { at: shanghaiParts(now).iso, type: 'deferred', slotId: slot.id, reason: slot.reason, to: slot.deferredTo }].slice(-300)
      save()
      emit({ ok: true, dryRun: dry, plan })
    } else if (args['plan-status']) {
      const { plan, slot } = findSlot(String(args.slot || ''))
      const status = String(args.status || '')
      if (!['planned', 'in_progress', 'done', 'deferred', 'cancelled'].includes(status)) throw new Error(`非法状态：${status}`)
      slot.status = status
      plan.revision = (plan.revision || 1) + 1
      plan.updatedAt = shanghaiParts(now).iso
      plan.events = [...(plan.events || []), { at: shanghaiParts(now).iso, type: 'status', slotId: slot.id, status }].slice(-300)
      save()
      emit({ ok: true, dryRun: dry, plan })
    } else if (args['plan-pin']) {
      const { plan, slot } = findSlot(String(args.slot || ''))
      slot.fixed = true
      slot.movable = false
      plan.revision = (plan.revision || 1) + 1
      plan.updatedAt = shanghaiParts(now).iso
      plan.events = [...(plan.events || []), { at: shanghaiParts(now).iso, type: 'pinned', slotId: slot.id }].slice(-300)
      save()
      emit({ ok: true, dryRun: dry, plan })
    } else {
      emit({ ok: false, error: '未知的计划子命令' })
      process.exitCode = 2
    }
  } catch (err) {
    emit({ ok: false, error: String(err?.message || err) })
    process.exitCode = 2
  }
}

if (args['self-test']) {
  runSelfTest()
} else if (args['sentinel-check']) {
  const state = readState(typeof args.state === 'string' ? args.state : undefined)
  const now = args.now ? new Date(args.now) : new Date()
  const date = typeof args.date === 'string' ? args.date : shanghaiParts(now).date
  const node = typeof args.node === 'string' ? args.node : 'manual'
  const run = sentinelRunFor(state, date, node)
  const output = {
    ok: Boolean(run), date, node,
    blocker: run ? null : 'sentinel_run_missing',
    sentinelRun: run ? { at: run.at, node: run.node || node, newLines: run.newLines || 0, alertCount: run.alertCount || 0, p0Count: run.p0Count || 0, p1Count: run.p1Count || 0, reportFile: run.reportFile || null } : null,
  }
  process.stdout.write(JSON.stringify(output, null, 2) + '\n')
  if (!run) process.exitCode = 2
} else if (args['stability-test']) {
  runStability()
} else if (args['plan-init'] || args['plan-show'] || args['plan-add-temp'] || args['plan-add-request'] || args['plan-reschedule'] || args['plan-move'] || args['plan-defer'] || args['plan-status'] || args['plan-pin']) {
  runPlanCli()
} else {
  const state = readState(typeof args.state === 'string' ? args.state : undefined)
  const repo = args.repo || state.repo
  const now = args.now ? new Date(args.now) : new Date()
  const output = evaluatePreflight({ state, repo, now, windowKeyArg: args.window, online: Boolean(args.online) })
  process.stdout.write(JSON.stringify(output, null, 2) + '\n')
  if (!output.ok) process.exitCode = 2
}
