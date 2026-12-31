#!/usr/bin/env node
/**
 * 自动开发｜规格文件（P1，借鉴 OpenSpec/Spec Kit）
 * 用法：
 *   node scripts/spec.mjs create --version <v> --problem <text> --evidence <text> --acceptance <text> --expected-effect <text> [--risk <text>] [--workspace DIR]
 *   node scripts/spec.mjs check --version <v>
 *   node scripts/spec.mjs list
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeTextAtomic, redactText, nowIso } from './state-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WS = path.resolve(__dirname, '..');
const REQUIRED = ['## Problem', '## Evidence', '## Acceptance', '## ExpectedEffect', '## Risk / Rollback'];
function parse(argv) {
  const o = { _: [], workspace: DEFAULT_WS, version: null, problem: null, evidence: null, acceptance: null, expectedEffect: null, risk: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) { o._.push(a); continue; }
    if (a === '--workspace') o.workspace = argv[++i];
    else if (a === '--version') o.version = argv[++i];
    else if (a === '--problem') o.problem = argv[++i];
    else if (a === '--evidence') o.evidence = argv[++i];
    else if (a === '--acceptance') o.acceptance = argv[++i];
    else if (a === '--expected-effect') o.expectedEffect = argv[++i];
    else if (a === '--risk') o.risk = argv[++i];
  }
  return o;
}
const args = parse(process.argv.slice(2));
const cmd = args._[0];
const specFile = (v) => path.join(args.workspace, 'specs', `${v}.md`);

if (cmd === 'create') {
  if (!args.version || !args.problem || !args.acceptance || !args.expectedEffect) { console.error('create requires --version --problem --acceptance --expected-effect'); process.exit(2); }
  const md = [
    `# Spec ${args.version}`, '',
    `- 生成时间：${nowIso()}`,
    `- 版本：${args.version}`, '',
    '## Problem', '', redactText(args.problem, 600), '',
    '## Evidence', '', redactText(args.evidence || '（无）', 600), '',
    '## Acceptance', '', redactText(args.acceptance, 600), '',
    '## ExpectedEffect', '', redactText(args.expectedEffect, 400), '',
    '## Risk / Rollback', '', redactText(args.risk || '低风险；异常时回退上一发布版本并恢复备份。', 400), '',
  ].join('\n');
  writeTextAtomic(specFile(args.version), md);
  console.log(JSON.stringify({ ok: true, version: args.version, file: `specs/${args.version}.md` }, null, 2));
} else if (cmd === 'check') {
  if (!args.version) { console.error('check requires --version'); process.exit(2); }
  const f = specFile(args.version);
  if (!fs.existsSync(f)) { console.log(JSON.stringify({ ok: false, code: 'SPEC_MISSING', version: args.version }, null, 2)); process.exit(1); }
  const text = fs.readFileSync(f, 'utf8');
  const missing = REQUIRED.filter((h) => !text.includes(h));
  const ok = missing.length === 0;
  console.log(JSON.stringify({ ok, version: args.version, file: `specs/${args.version}.md`, missing }, null, 2));
  process.exit(ok ? 0 : 1);
} else if (cmd === 'list') {
  const dir = path.join(args.workspace, 'specs');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : [];
  console.log(JSON.stringify({ ok: true, specs: files }, null, 2));
} else {
  console.error('Unknown command. Use create|check|list'); process.exit(2);
}
