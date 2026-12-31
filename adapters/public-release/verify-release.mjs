// 发布后核验：远端 tag、main、npm 版本与 GitHub Actions 工作流结论；可记录到 state.releaseHistory。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs, readState, commitState, shanghaiParts } from './_lib.mjs'
import { runNpm } from '../../core/npm-runner.mjs'

const args = parseArgs()
const now = args.now ? new Date(args.now) : new Date()
const state = readState()
const repo = args.repo || state.repo
const version = args.version || state.last_release?.version || state.current_version
const waitCiMode = Boolean(args['wait-ci'] || args.waitCi)
if (!version && !waitCiMode) {
  process.stderr.write('缺少 --version 或 state.last_release.version\n')
  process.exit(1)
}
const tag = version ? `v${version}` : ''

function git(gitArgs) {
  const r = spawnSync('git', gitArgs, { cwd: repo, encoding: 'utf8', windowsHide: true })
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}

const head = args.head || git(['rev-parse', 'HEAD']).out
const remote = git(['remote', 'get-url', 'origin']).out
let slug = args.githubRepo || process.env.CARLOS_FLYWHEEL_GITHUB_REPO || null
const m = /github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/i.exec(remote)
if (!slug && m) slug = m[1]
if (!slug) {
  process.stderr.write('缺少 GitHub 仓库坐标：请用 --github-repo、CARLOS_FLYWHEEL_GITHUB_REPO 或配置 git remote origin\n')
  process.exit(2)
}
let npmPackage = args.npmPackage || process.env.CARLOS_FLYWHEEL_NPM_PACKAGE || null
if (!npmPackage && repo) {
  try { const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')); npmPackage = pkg.name || null } catch { /* ignore */ }
}
if (!npmPackage) {
  process.stderr.write('缺少 npm 包名：请用 --npm-package、CARLOS_FLYWHEEL_NPM_PACKAGE 或仓库 package.json\n')
  process.exit(2)
}

// 推 main 后、打 tag 前等待三平台 CI：失败/超时返回非 0，避免在失败提交上留下不可复用的 tag。
if (waitCiMode) {
  const sha = args.sha || head
  const timeoutSec = Math.max(30, Number(args.timeout || 1800))
  const intervalSec = Math.max(5, Number(args.interval || 20))
  const started = Date.now()
  const deadline = started + timeoutSec * 1000
  let last = null
  while (true) {
    try {
      const res = await fetch(`https://api.github.com/repos/${slug}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=20`, {
        headers: { 'User-Agent': 'carlos-flywheel-verify', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const data = await res.json()
        const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : []
        const match = runs.find(r => r.head_sha === sha && r.event === 'push' && (r.name === 'CI' || String(r.path || '').includes('ci.yml')))
          || runs.find(r => r.head_sha === sha && r.event === 'push')
          || runs.find(r => r.head_sha === sha)
        if (match) {
          let jobs = []
          try {
            const jr = await fetch(`https://api.github.com/repos/${slug}/actions/runs/${match.id}/jobs?per_page=100`, {
              headers: { 'User-Agent': 'carlos-flywheel-verify', Accept: 'application/vnd.github+json' },
              signal: AbortSignal.timeout(15000),
            })
            if (jr.ok) jobs = (await jr.json()).jobs || []
          } catch { /* job 列表失败时仍以 workflow conclusion 判定 */ }
          const failedJobs = jobs
            .filter(j => !['success', 'skipped', 'neutral'].includes(j.conclusion || ''))
            .map(j => ({ name: j.name, status: j.status, conclusion: j.conclusion || null, url: j.html_url || null }))
          last = {
            runId: match.id, name: match.name, status: match.status, conclusion: match.conclusion || null,
            url: match.html_url || null, headSha: match.head_sha, createdAt: match.created_at,
            jobs: jobs.map(j => ({ name: j.name, status: j.status, conclusion: j.conclusion || null })),
            failedJobs,
          }
          if (match.status === 'completed') {
            const ok = match.conclusion === 'success' && failedJobs.length === 0
            process.stdout.write(JSON.stringify({
              ok, sha, slug, waitedSeconds: Math.round((Date.now() - started) / 1000), ...last,
            }, null, 2) + '\n')
            process.exit(ok ? 0 : 1)
          }
        } else {
          last = { status: 'queued', conclusion: null, note: 'workflow run not found yet' }
        }
      } else {
        last = { error: `HTTP ${res.status}` }
      }
    } catch (e) {
      last = { error: String(e.message || e).slice(0, 200) }
    }
    if (Date.now() >= deadline) {
      process.stdout.write(JSON.stringify({
        ok: false, sha, slug, reason: 'timeout', timeoutSeconds: timeoutSec,
        waitedSeconds: Math.round((Date.now() - started) / 1000), last,
      }, null, 2) + '\n')
      process.exit(2)
    }
    process.stderr.write(`wait-ci: ${sha.slice(0, 8)} ${last?.status || last?.error || 'no run yet'}\n`)
    await new Promise(r => setTimeout(r, intervalSec * 1000))
  }
}

const lsRemote = (ref) => {
  const r = git(['ls-remote', 'origin', ref])
  if (r.code !== 0) return { ok: false, sha: null, error: r.err.slice(0, 200) }
  const line = r.out.split(/\r?\n/).find(l => l.endsWith(ref) && !l.endsWith(`${ref}^{}`)) || r.out.split(/\r?\n/)[0] || ''
  const sha = line.split(/\s+/)[0] || null
  return { ok: Boolean(sha), sha }
}

const tagRemote = lsRemote(`refs/tags/${tag}`)
const mainRemote = lsRemote('refs/heads/main')

let npmVersion = null
let npmReachable = false
let npmError = null
try {
  const spec = npmPackage + (/^\d+\.\d+\.\d+$/.test(String(version)) ? '@' + version : '')
  const r = runNpm(['view', spec, 'version'], { cwd: repo, encoding: 'utf8', timeout: 20000, windowsHide: true })
  if (r.status === 0 && r.stdout) { npmVersion = r.stdout.trim().split(/\s+/).pop(); npmReachable = true }
  else { npmError = (r.stderr || r.stdout || 'npm view 失败').trim().slice(0, 200); npmReachable = r.status !== null && !/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN/i.test(r.stderr || '') }
} catch (e) { npmError = String(e.message || e).slice(0, 200) }

let workflow = null
let workflowReachable = false
let workflowError = null
try {
  const res = await fetch(`https://api.github.com/repos/${slug}/actions/runs?per_page=20`, {
    headers: { 'User-Agent': 'carlos-flywheel-verify', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15000),
  })
  if (res.ok) {
    workflowReachable = true
    const data = await res.json()
    const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : []
    const match = runs.find(r => r.head_sha === tagRemote.sha) || runs.find(r => r.head_branch === tag || r.display_title?.includes(tag))
    if (match) {
      workflow = { runId: match.id, name: match.name, status: match.status, conclusion: match.conclusion, url: match.html_url, headSha: match.head_sha, createdAt: match.created_at }
    }
  } else workflowError = `HTTP ${res.status}`
} catch (e) { workflowError = String(e.message || e).slice(0, 200) }

const checks = {
  tagPushed: Boolean(tagRemote.ok),
  tagMatchesHead: Boolean(tagRemote.ok && head && tagRemote.sha === head),
  mainPushed: Boolean(mainRemote.ok),
  npmReachable,
  npmPublished: npmReachable && npmVersion === version,
  workflowReachable,
  workflowFound: Boolean(workflow),
  workflowSuccess: workflow ? workflow.status === 'completed' && workflow.conclusion === 'success' : false,
}
const warnings = []
if (!npmReachable) warnings.push('npm_unreachable')
if (!workflowReachable) warnings.push('github_api_unreachable')
if (workflow && !checks.workflowSuccess) warnings.push(`workflow_${workflow.status}_${workflow.conclusion || 'pending'}`)
const ok = checks.tagPushed && checks.tagMatchesHead && checks.mainPushed && checks.npmPublished && checks.workflowSuccess

const verifiedAt = shanghaiParts(now).iso
if (args.record) {
  commitState((st) => {
    st.releaseHistory = Array.isArray(st.releaseHistory) ? st.releaseHistory : []
    let entry = st.releaseHistory.find(e => e.version === version)
    if (!entry) {
      entry = { version, tag, commit: head, recordedAt: verifiedAt }
      st.releaseHistory.push(entry)
    }
    entry.commit = entry.commit || head
    entry.tagRemoteSha = tagRemote.sha
    entry.mainRemoteSha = mainRemote.sha
    entry.npmVersion = npmVersion
    entry.npmPublished = checks.npmPublished
    entry.workflow = workflow
    entry.verifiedAt = verifiedAt
    entry.verified = ok
    if (st.last_release && st.last_release.version === version) {
      st.last_release.verifiedAt = verifiedAt
      st.last_release.npmVersion = npmVersion
      st.last_release.workflow = workflow
      st.last_release.verified = ok
    }
    return st
  })
}

process.stdout.write(JSON.stringify({
  ok,
  version, tag, head,
  remote: { tag: tagRemote.sha, main: mainRemote.sha },
  npm: { reachable: npmReachable, version: npmVersion, error: npmError },
  workflow: workflow || { error: workflowError },
  checks, warnings,
  verifiedAt,
  recorded: Boolean(args.record),
}, null, 2) + '\n')
if (!ok) process.exitCode = 1
