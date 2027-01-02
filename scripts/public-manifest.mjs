// 公开仓库/公开 npm 包的文件清单与隐私扫描规则（被 prepare/check 脚本和测试复用）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PUBLIC_PATHS = [
  '.gitignore',
  '.github',
  '.githooks',
  'package.json',
  'README.md',
  'README.zh-CN.md',
  'README.ja.md',
  'README.ru.md',
  'LICENSE',
  'NOTICE',
  'bin',
  'core',
  'lib',
  'adapters',
  'scripts/check-pack.mjs',
  'scripts/check-public-release.mjs',
  'scripts/prepare-public-repo.mjs',
  'scripts/public-manifest.mjs',
  'scripts/migrate-to-flywheel.mjs',
  'test',
  'docs/opencode-cli.md',
  'docs/license-audit.md',
  'docs/cli.md',
  'docs/cli.zh-CN.md',
  'docs/cli.ja.md',
  'docs/cli.ru.md',
  'docs/i18n.md',
  'docs/automation-loop.md',
  'CHANGELOG.md',
  'examples',
  'templates',
];

export const FORBIDDEN_NAME_PATTERNS = [
  /(^|\/)backups\//,
  /(^|\/)workspaces\//,
  /(^|\/)projects\//,
  /(^|\/)current\.md$/,
  /(^|\/)docs\/public-cutover-prompts\.json$/,
  new RegExp('(^|/)docs/' + ['carlos', 'flow', 'public', 'migration'].join('-') + '\\.md$'),
  /(^|\/)docs\/reference-boris-12-habits\.md$/,
];

// 公开源码中只包含通用模式，不写入任何真实用户名、邮箱或本机路径。
// 内部额外私密词条放在数据目录 `~/.carlos-flywheel/privacy-terms.txt`（不入库），
// 发布前在维护者机器上运行时会自动加载；CI/公开环境没有该文件时仍执行通用规则。
export const PRIVATE_PATTERNS = [
  { id: 'windows-user-dir', re: new RegExp('[A-Za-z]:[\\\\/]Users[\\\\/][^\\\\/\\s"\']+', 'i') },
  { id: 'posix-user-dir', re: new RegExp('(^|[^\\\\w])/(?:Users|home)/[A-Za-z0-9._-]+') },
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'github-token', re: /\b(?:ghp_|gho_|ghu_|ghs_|github_pat_)[A-Za-z0-9_]{20,}/ },
  { id: 'npm-or-sk-token', re: /\b(?:npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})/ },
];
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ALLOWED_EMAIL_DOMAINS = /@(?:example\.invalid|example\.com|users\.noreply\.github\.com)$/i;
const DRIVE_RE = /\b[A-Za-z]:[\\/][^\s"'<>|]+/g;
const ALLOWED_DRIVE_PREFIX = /^[A-Za-z]:[\\/](?:path|example|other|work|repo|project)(?:[\\/]|$)/i;

export function loadPrivateTerms(env = process.env) {
  const file = env.CARLOS_FLYWHEEL_PRIVATE_TERMS_FILE || path.join(os.homedir(), '.carlos-flywheel', 'privacy-terms.txt');
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  } catch { return []; }
}

function normalizeEscaped(text) {
  return String(text || '').replace(/\\([\/.@_-])/g, '$1').replace(/\\\\/g, '/');
}

// 内部耦合词条：拼装构造，避免扫描器自身包含连续敏感词。
const _j = (...parts) => parts.join('');
export const INTERNAL_TERM_RULES = [
  { id: 'internal-legacy-host-a', re: new RegExp(_j('Cindy', 'Global'), 'i') },
  { id: 'internal-legacy-host-b', re: new RegExp(_j('cindy', '-brain'), 'i') },
  { id: 'internal-legacy-home-dir', re: new RegExp(_j('\\.', 'cindy'), 'i') },
  { id: 'internal-legacy-scheduler', re: new RegExp(_j('cindy', '_scheduler'), 'i') },
  { id: 'internal-legacy-project', re: new RegExp(_j('carlos', '-flow', '-public'), 'i') },
  { id: 'internal-legacy-pure-project', re: new RegExp(_j('carlos', '-flow', '-cindy-pure'), 'i') },
  { id: 'internal-legacy-repo', re: new RegExp(_j('carlos', '-flow'), 'i') },
  { id: 'internal-legacy-build-path', re: new RegExp(_j('plugin-build/', 'carlos', '-flow'), 'i') },
  { id: 'internal-legacy-home-env', re: new RegExp(_j('CARLOS_FLOW', '_HOME')) },
  { id: 'internal-legacy-pure-env', re: new RegExp(_j('CARLOS_PURE', '_WORKSPACE')) },
  { id: 'internal-legacy-session-env', re: new RegExp(_j('CINDY_SESSION', '_DB')) },
  { id: 'internal-legacy-pure-workspace-env', re: new RegExp(_j('CARLOS_FLYWHEEL_PURE', '_WORKSPACE')) },
  { id: 'internal-legacy-ui', re: new RegExp(_j('cindy', '-ui'), 'i') },
  { id: 'internal-legacy-install-symbol', re: new RegExp(_j('resolveInstall', 'Dir')) },
  { id: 'internal-legacy-word-a', re: new RegExp(_j('公', '版')) },
  { id: 'internal-legacy-word-b', re: new RegExp(_j('专', '版')) },
];
const INTERNAL_ALLOW = {};

export function scanContent(text, privateTerms = null, options = {}) {
  const s = String(text || '');
  const terms = Array.isArray(privateTerms) ? privateTerms : loadPrivateTerms();
  const hits = [];
  for (const p of PRIVATE_PATTERNS) {
    if (p.re.test(s)) hits.push(p.id);
  }
  for (const m of s.match(EMAIL_RE) || []) {
    if (!ALLOWED_EMAIL_DOMAINS.test(m)) { hits.push('personal-email'); break; }
  }
  for (const m of s.match(DRIVE_RE) || []) {
    if (!ALLOWED_DRIVE_PREFIX.test(m)) { hits.push('absolute-local-path'); break; }
  }
  const normalized = normalizeEscaped(s);
  for (let i = 0; i < terms.length; i++) {
    if (s.includes(terms[i]) || normalized.includes(terms[i])) { hits.push('private-term#' + (i + 1)); }
  }
  const allow = options && options.file ? (INTERNAL_ALLOW[options.file] || new Set()) : new Set();
  for (const rule of INTERNAL_TERM_RULES) {
    if (!allow.has(rule.id) && rule.re.test(s)) hits.push(rule.id);
  }
  return [...new Set(hits)];
}
