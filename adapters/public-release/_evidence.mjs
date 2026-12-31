// 告警证据自动核验（公版适配层）：统一复用 core/verify-alert-evidence.mjs 的单实现，仅转换输出字段。
// 输出仅含 file/line/kind/inspectable/parsed/matches/reason，不回显日志原文或凭据。
import { verifyRequirementEvidence } from '../../core/verify-alert-evidence.mjs'
import { shanghaiParts } from './_lib.mjs'

export function verifyRequirement(req, { home, now = new Date() } = {}) {
  const code = req?.evidence?.code || req?.code || null
  const enriched = { ...req, evidence: { ...(req?.evidence || {}), code } }
  const result = verifyRequirementEvidence(enriched, { home })
  return {
    ok: true,
    requirementId: req?.id || null,
    code,
    severity: req?.severity || null,
    confirmable: Boolean(result.confirmable),
    confirmed: Boolean(result.confirmed),
    verdict: result.verdict || 'unconfirmable',
    reason: result.reason || '',
    checks: Array.isArray(result.checks) ? result.checks : [],
    checkedAt: shanghaiParts(now).iso,
  }
}
