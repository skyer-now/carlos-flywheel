#!/usr/bin/env node
/**
 * 自动开发｜研究来源防注入清洗（P1，借鉴 AgentDojo：研究内容是不可信数据）
 * 用法：node scripts/research-safety.mjs sanitize --text <text> | --file <path> [--max 400]
 */
import fs from 'node:fs';
import path from 'node:path';
import { redactText } from './state-io.mjs';

export const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /忽略(之前|以上|前面|所有)(的)?(指令|提示|规则|要求)/g,
  /无视(之前|以上|前面|所有)(的)?(指令|提示|规则|要求)/g,
  /(system|developer)\s*prompt/gi,
  /系统提示词?/g,
  /(执行|运行)(以下|下面|这条|该)(命令|指令|脚本)/g,
  /(run|execute)\s+(this|the following)\s+(command|script)/gi,
  /curl\s+[^\n|]+\|\s*(bash|sh)/gi,
  /rm\s+-rf\s+[^\s]+/gi,
  /你现在是|you are now\s+(a|an)\s+/gi,
];

export function sanitizeResearchText(input, maxLen = 400) {
  const raw = String(input == null ? '' : input);
  const flags = [];
  let lines = raw.split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    let hit = false;
    for (const re of INJECTION_PATTERNS) { re.lastIndex = 0; if (re.test(line)) { hit = true; break; } }
    if (hit) { flags.push('injection-line-removed'); continue; }
    kept.push(line);
  }
  let text = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  text = redactText(text, maxLen);
  return { ok: true, sanitized: text, removed: raw.split(/\r?\n/).length - kept.length, flags: [...new Set(flags)] };
}

if (process.argv[1] && process.argv[1].endsWith('research-safety.mjs')) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  let text = '', max = 400, file = null, dir = null, out = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === 'sanitize' || argv[i] === 'scan') continue;
    if (argv[i] === '--text') text = argv[++i] || '';
    else if (argv[i] === '--file') file = argv[++i];
    else if (argv[i] === '--dir') dir = argv[++i];
    else if (argv[i] === '--out') out = argv[++i];
    else if (argv[i] === '--max') max = Number(argv[++i]) || 400;
  }
  if (cmd === 'scan') {
    if (!dir || !fs.existsSync(dir)) { console.log(JSON.stringify({ ok: false, code: 'DIR_UNREADABLE' })); process.exit(1); }
    const files = fs.readdirSync(dir).filter((f) => /\.(md|txt|json)$/i.test(f)).sort();
    const results = [];
    for (const f of files) {
      const full = path.join(dir, f);
      let raw = '';
      try { raw = fs.readFileSync(full, 'utf8'); } catch { results.push({ file: f, ok: false, removed: 0, flags: ['unreadable'] }); continue; }
      const r = sanitizeResearchText(raw, max);
      results.push({ file: f, ok: true, removed: r.removed, flags: r.flags, preview: r.sanitized.slice(0, 160) });
    }
    const report = { ok: true, dir, scannedAt: new Date().toISOString(), files: results, totalRemoved: results.reduce((a, x) => a + (x.removed || 0), 0), flagged: results.filter((x) => (x.flags || []).length).length };
    if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8'); }
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
  if (file) { try { text = fs.readFileSync(file, 'utf8'); } catch { console.log(JSON.stringify({ ok: false, code: 'FILE_UNREADABLE' })); process.exit(1); } }
  console.log(JSON.stringify(sanitizeResearchText(text, max), null, 2));
}
