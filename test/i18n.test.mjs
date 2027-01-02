import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FORWARD } from '../lib/cli/commands.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.resolve(HERE, '..');
const CLI = path.join(HUB, 'bin', 'carlos-flywheel.mjs');

function envFor(home, extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('CARLOS_FLYWHEEL_')) delete env[k];
  return { ...env, CARLOS_FLYWHEEL_HOME: home, ...extra };
}
function run(args, env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: HUB, encoding: 'utf8', windowsHide: true, timeout: 60000, env });
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
function setup(tmp) {
  const repo = path.join(tmp, 'repo');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'repo', version: '1.0.0' }, null, 2) + '\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'i18n@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'i18n'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });
  return { repo, home };
}

test('i18n：默认英语；--lang/environment/project config 支持 en/zh/ja/ru 与别名；非法语言退出码 2', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-i18n-'));
  try {
    const { repo, home } = setup(tmp);
    const env = envFor(home);
    const ver = run(['--version'], env);
    assert.equal(ver.code, 0);
    assert.match(ver.stdout, /carlos-flywheel 0\./);

    const hEn = run(['--help'], env);
    assert.equal(hEn.code, 0, hEn.stderr);
    assert.match(hEn.stdout, /Usage:/);
    assert.match(hEn.stdout, /Default: English/);
    assert.doesNotMatch(hEn.stdout, /用法：/);

    const hZh = run(['--lang', 'zh', '--help'], env);
    assert.equal(hZh.code, 0);
    assert.match(hZh.stdout, /用法：/);
    assert.match(hZh.stdout, /语言：/);
    const hAlias = run(['--lang=zh-CN', '--help'], env);
    assert.equal(hAlias.code, 0);
    assert.match(hAlias.stdout, /用法：/);
    const hJa = run(['--lang', 'ja', '--help'], env);
    assert.equal(hJa.code, 0);
    assert.match(hJa.stdout, /使い方：|使い方:/);
    const hRu = run(['--lang', 'ru', '--help'], env);
    assert.equal(hRu.code, 0);
    assert.match(hRu.stdout, /Использование:/);
    const hEnvJa = run(['--help'], envFor(home, { CARLOS_FLYWHEEL_LANG: 'ja' }));
    assert.equal(hEnvJa.code, 0);
    assert.match(hEnvJa.stdout, /使い方/);

    const bad = run(['--lang', 'ar', '--help'], env);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, /en, zh, ja, ru/);

    for (const [lang, usage] of [['en', 'Usage:'], ['zh', '用法：'], ['ja', '使い方:'], ['ru', 'Использование:']]) {
      for (const cmd of Object.keys(FORWARD)) {
        const r = run(['--lang', lang, cmd, '--help'], env);
        assert.equal(r.code, 0, `${lang}/${cmd}: ${r.stderr}`);
        assert.ok(r.stdout.includes(usage), `${lang}/${cmd} missing ${usage}`);
      }
    }

    const dryEn = run(['init', '--repo', repo, '--id', 'demo-en', '--dry-run'], env);
    assert.equal(dryEn.code, 0, dryEn.stderr);
    assert.match(dryEn.stdout, /Will create project/);
    assert.match(dryEn.stdout, /Will create:/);
    assert.doesNotMatch(dryEn.stdout, /将创建项目/);

    const zhInit = run(['init', '--repo', repo, '--id', 'demo-zh', '--lang', 'zh'], env);
    assert.equal(zhInit.code, 0, zhInit.stderr);
    assert.match(zhInit.stdout, /已初始化项目/);
    const cfgZh = JSON.parse(fs.readFileSync(path.join(home, 'projects', 'demo-zh.json'), 'utf8'));
    assert.equal(cfgZh.language, 'zh');
    assert.match(fs.readFileSync(path.join(home, 'workspaces', 'demo-zh', 'RUNBOOK.md'), 'utf8'), /运行手册/);
    const showZh = run(['project', 'show', 'demo-zh'], env);
    assert.equal(showZh.code, 0);
    assert.match(showZh.stdout, /项目：/);
    const showEnOverride = run(['project', 'show', 'demo-zh', '--lang', 'en'], env);
    assert.match(showEnOverride.stdout, /Project:/);
    const showEnvOverride = run(['project', 'show', 'demo-zh'], envFor(home, { CARLOS_FLYWHEEL_LANG: 'ja' }));
    assert.match(showEnvOverride.stdout, /プロジェクト：/);

    for (const [lang, id, marker] of [['en', 'demo-en', /Runbook \(generic workflow\)/], ['ja', 'demo-ja', /ランブック/], ['ru', 'demo-ru', /Ежедневный цикл/]]) {
      const r = run(['init', '--repo', repo, '--id', id, '--lang', lang], env);
      assert.equal(r.code, 0, r.stderr || r.stdout);
      assert.match(fs.readFileSync(path.join(home, 'workspaces', id, 'RUNBOOK.md'), 'utf8'), marker);
    }

    const badErrEn = run(['init', '--repo', path.join(tmp, 'missing'), '--id', 'x'], env);
    assert.equal(badErrEn.code, 2);
    assert.match(badErrEn.stderr, /^Error: Repository directory does not exist/);
    const badErrZh = run(['init', '--repo', path.join(tmp, 'missing'), '--id', 'x', '--lang', 'zh'], env);
    assert.equal(badErrZh.code, 2);
    assert.match(badErrZh.stderr, /^错误：仓库目录不存在/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('i18n：--json 字段与错误码语言无关；文档/模板四语文件齐全且默认文档为英语', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flywheel-i18n-json-'));
  try {
    const { repo, home } = setup(tmp);
    const env = envFor(home);
    const init = run(['init', '--repo', repo, '--id', 'demo', '--json'], env);
    assert.equal(init.code, 0, init.stderr || init.stdout);
    const showEn = JSON.parse(run(['project', 'show', 'demo', '--json', '--lang', 'en'], env).stdout);
    const showJa = JSON.parse(run(['project', 'show', 'demo', '--json', '--lang', 'ja'], env).stdout);
    assert.deepEqual(Object.keys(showEn).sort(), Object.keys(showJa).sort());
    assert.equal(showEn.id, 'demo');
    assert.equal(showJa.id, 'demo');
    const tEn = JSON.parse(run(['task', 'add', '--project', 'demo', '--title', 'task en', '--priority', 'P1', '--json', '--lang', 'en'], env).stdout);
    const tRu = JSON.parse(run(['task', 'add', '--project', 'demo', '--title', 'task ru', '--priority', 'P1', '--json', '--lang', 'ru'], env).stdout);
    assert.deepEqual(Object.keys(tEn.task).sort(), Object.keys(tRu.task).sort());
    assert.equal(tEn.ok, true); assert.equal(tRu.ok, true);

    const files = ['README.md', 'README.zh-CN.md', 'README.ja.md', 'README.ru.md', 'docs/cli.md', 'docs/cli.zh-CN.md', 'docs/cli.ja.md', 'docs/cli.ru.md', 'docs/i18n.md', 'templates/generic-RUNBOOK.md', 'templates/generic-RUNBOOK.zh-CN.md', 'templates/generic-RUNBOOK.ja.md', 'templates/generic-RUNBOOK.ru.md'];
    for (const f of files) assert.equal(fs.existsSync(path.join(HUB, f)), true, `missing ${f}`);
    const readme = fs.readFileSync(path.join(HUB, 'README.md'), 'utf8');
    assert.match(readme, /Languages:/);
    assert.match(readme, /README\.zh-CN\.md/);
    assert.match(readme, /README\.ja\.md/);
    assert.match(readme, /README\.ru\.md/);
    const i18nDoc = fs.readFileSync(path.join(HUB, 'docs', 'i18n.md'), 'utf8');
    assert.match(i18nDoc, /--lang en\|zh\|ja\|ru/);
    assert.match(i18nDoc, /CARLOS_FLYWHEEL_LANG/);
    const pkg = JSON.parse(fs.readFileSync(path.join(HUB, 'package.json'), 'utf8'));
    for (const f of ['README.zh-CN.md', 'README.ja.md', 'README.ru.md', 'docs/cli.ja.md', 'docs/i18n.md']) assert.ok(pkg.files.includes(f), `package files missing ${f}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
