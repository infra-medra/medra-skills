import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const diffPackBin = path.join(root, 'catalog-skills', 'medra-review', 'scripts', 'diff-pack.mjs');
const surfaceBin = path.join(root, 'catalog-skills', 'medra-security', 'scripts', 'surface.mjs');
const driftBin = path.join(root, 'catalog-skills', 'medra-spec-sync', 'scripts', 'drift.mjs');

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const write = (dir, rel, text) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const runScript = (script, cwd, args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });

test('medra-review/scripts/diff-pack.mjs inventories code, tests, docs and handles errors', () => {
  const nonGit = tmp('medra-rev-nongit-');
  const errNonGit = runScript(diffPackBin, nonGit, ['--json']);
  assert.equal(errNonGit.status, 4);
  assert.equal(JSON.parse(errNonGit.stdout).ok, false);

  const dir = tmp('medra-rev-');
  assert.equal(runScript(diffPackBin, dir, ['--nope']).status, 2);
  assert.equal(runScript(diffPackBin, dir, ['--staged', '--base', 'HEAD']).status, 2);
  assert.equal(runScript(diffPackBin, dir, ['--version']).status, 0);

  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'user.email', 't@example.com');
  write(dir, 'src/app.js', 'export const a = 1;\n');
  write(dir, 'test/app.test.js', 'import assert from "node:assert";\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');

  write(dir, 'src/app.js', 'export const a = 1;\nexport const b = 2;\n');
  write(dir, 'test/app.test.js', 'import assert from "node:assert";\nassert.ok(true);\n');
  write(dir, 'docs/notes.md', '# Notes\nHello\n');

  const r = runScript(diffPackBin, dir, ['--json']);
  assert.equal(r.status, 0, r.stderr);
  const pack = JSON.parse(r.stdout);
  assert.equal(pack.ok, true);
  assert.equal(pack.mode, 'working-tree');
  assert.equal(pack.totals.files, 3);
  assert.deepEqual(pack.totals.by_category, { code: 1, tests: 1, config: 0, docs: 1 });
  assert.equal(pack.files.find((f) => f.file === 'docs/notes.md').status, 'untracked');
});

test('medra-security/scripts/surface.mjs finds manifests, sensitive paths and flags .env without leaking secrets', () => {
  const dir = tmp('medra-sec-');
  assert.equal(runScript(surfaceBin, dir, ['--bad-flag']).status, 2);
  assert.equal(runScript(surfaceBin, dir, ['--version']).status, 0);

  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'user.email', 't@example.com');
  write(dir, 'package.json', '{"name":"demo","version":"1.0.0"}\n');
  write(dir, 'src/auth/login.js', 'export function login() { return true; }\n');
  write(dir, 'src/utils/math.js', 'export const add = (a, b) => a + b;\n');
  write(dir, '.env', 'SUPER_SECRET_TOKEN=sk_live_12345\n');
  git(dir, 'add', 'package.json', 'src/auth/login.js', 'src/utils/math.js');
  git(dir, 'commit', '-q', '-m', 'init');

  const r = runScript(surfaceBin, dir, ['--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /sk_live_12345/);
  assert.doesNotMatch(r.stderr, /sk_live_12345/);
  assert.doesNotMatch(r.stdout, /SUPER_SECRET_TOKEN/);

  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.ok(out.manifests.includes('package.json'));
  assert.ok(out.sensitive_paths.includes('src/auth/login.js'));
  assert.deepEqual(out.secret_files, [{ file: '.env', kind: 'env' }]);
});

test('medra-security/scripts/surface.mjs leaves out installed agent skills and tool caches, keeps real secrets and workflows', () => {
  const dir = tmp('medra-sec-noise-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'user.email', 't@example.com');
  write(dir, 'package.json', '{"name":"demo"}\n');
  write(dir, 'README.md', '# demo\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  write(dir, '.claude/skills/medra-flow/scripts/package.json', '{"type":"module"}\n');
  write(dir, '.agents/skills/x/package.json', '{}\n');
  write(dir, 'web/.angular/cache/22/deps/package.json', '{}\n');
  write(dir, '.claude/settings.json', '{}\n');
  write(dir, '.env', 'A=1\n');
  write(dir, '.github/workflows/ci.yml', 'name: ci\n');
  write(dir, 'src/auth/login.js', 'export const login = () => 1;\n');
  const out = JSON.parse(runScript(surfaceBin, dir, ['--base', 'HEAD', '--json']).stdout);
  assert.deepEqual(out.manifests.sort(), ['.github/workflows/ci.yml', 'package.json']);
  assert.ok(out.changed_files.every((f) => !f.startsWith('.claude/skills/') && !f.startsWith('.agents/skills/') && !f.includes('.angular/')), out.changed_files.join(','));
  assert.ok(out.changed_files.includes('.claude/settings.json'), 'an agent settings file is still a file to look at');
  assert.deepEqual(out.secret_files, [{ file: '.env', kind: 'env' }]);
  assert.ok(out.changed_sensitive_paths.includes('src/auth/login.js'));
});

test('medra-spec-sync/scripts/drift.mjs detects reverse drift, next_id, coverage gaps and orphaned citations', () => {
  const dir = tmp('medra-drift-');
  assert.equal(runScript(driftBin, dir, ['--unknown']).status, 2);
  assert.equal(runScript(driftBin, dir, ['--version']).status, 0);

  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 't');
  git(dir, 'config', 'user.email', 't@example.com');
  write(dir, 'docs/specs/auth/spec.md', [
    '# Auth', '', '**Capability:** `auth`', '**ID prefix:** `AUTH`', '**Paths:** `src/auth/**`', '',
    '## Purpose', '', 'Authentication.', '', '## Requirements', '',
    '<!-- retired: AUTH-002 -->', '',
    '### REQ AUTH-001: Login', '', 'The system SHALL log users in.', '',
    '#### Scenario AUTH-001.S1: Valid login', '', '- **Given** u', '- **When** l', '- **Then** ok', '',
    '#### Scenario AUTH-001.S2: Invalid login', '', '- **Given** u', '- **When** bad', '- **Then** deny', '',
  ].join('\n'));
  write(dir, 'src/auth/login.js', 'export const login = () => true;\n');
  write(dir, 'test/auth.test.js', '// Covers AUTH-001.S1 and stale AUTH-002.S1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init specs');

  write(dir, 'src/auth/login.js', 'export const login = (u) => Boolean(u);\n');
  write(dir, 'src/billing/charge.js', 'export const charge = () => 0;\n');

  const r = runScript(driftBin, dir, ['--check-coverage', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.capabilities.length, 1);

  const auth = out.capabilities[0];
  assert.equal(auth.capability, 'auth');
  assert.equal(auth.next_id, 'AUTH-003');
  assert.equal(auth.drifted, true);
  assert.deepEqual(auth.drifted_files, ['src/auth/login.js']);
  assert.deepEqual(out.unmapped_files, ['src/billing/charge.js']);

  assert.equal(out.coverage.total_scenarios, 2);
  assert.equal(out.coverage.covered_count, 1);
  assert.deepEqual(out.coverage.uncovered, ['AUTH-001.S2']);
  assert.deepEqual(out.coverage.orphaned_citations, [{ id: 'AUTH-002.S1', file: 'test/auth.test.js', reason: 'retired' }]);
});
