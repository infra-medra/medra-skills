import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'medra-skills.js');
const run = (args, opts = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', ...opts });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'medra-skills-'));

test('list shows medra-flow', () => {
  const r = run(['list', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const { skills } = JSON.parse(r.stdout);
  assert.ok(skills.some((s) => s.name === 'medra-flow' && s.description.length > 0));
});

test('the catalog lives in catalog-skills/, never in a root skills/ or .claude/.agents skills folder', () => {
  // Agents working on this repo load skills/ and .claude|.agents/skills as their own; the published ones must not land there.
  for (const dir of ['skills', '.claude/skills', '.agents/skills']) {
    const found = fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)).filter((n) => fs.existsSync(path.join(root, 'catalog-skills', n))) : [];
    assert.deepEqual(found, [], `${dir}/ holds catalog skills: ${found.join(', ')}`);
  }
  assert.ok(!fs.existsSync(path.join(root, 'skills')), 'use catalog-skills/ for published skills');
});

test('every skill has name and description frontmatter matching its folder', () => {
  for (const dir of fs.readdirSync(path.join(root, 'catalog-skills'))) {
    const text = fs.readFileSync(path.join(root, 'catalog-skills', dir, 'SKILL.md'), 'utf8');
    const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, `${dir}: no frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${dir}$`, 'm'));
    assert.match(fm[1], /^description: .{20,1024}$/m);
  }
});

test('install copies the skill into each target and writes a manifest', () => {
  const dir = tmp();
  const r = run(['install', 'medra-flow', '--target', 'claude,antigravity', '--dir', dir, '--json']);
  assert.equal(r.status, 0, r.stderr);
  for (const base of ['.claude/skills', '.agents/skills']) {
    const skill = path.join(dir, base, 'medra-flow');
    assert.ok(fs.existsSync(path.join(skill, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(skill, 'templates', 'proposal', 'template.md')));
    const manifest = JSON.parse(fs.readFileSync(path.join(skill, '.medra-skills.json'), 'utf8'));
    assert.equal(manifest.skill, 'medra-flow');
    assert.ok(manifest.files['SKILL.md']);
  }
});

test('reinstall replaces its own files, refuses edited ones without --force', () => {
  const dir = tmp();
  assert.equal(run(['install', '--target', 'claude', '--dir', dir]).status, 0);
  assert.equal(run(['install', '--target', 'claude', '--dir', dir]).status, 0, 'unchanged files are replaceable');
  const skillMd = path.join(dir, '.claude/skills/medra-flow/SKILL.md');
  fs.appendFileSync(skillMd, '\nlocal edit\n');
  const refused = run(['install', '--target', 'claude', '--dir', dir]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--force/);
  assert.match(fs.readFileSync(skillMd, 'utf8'), /local edit/);
  assert.equal(run(['install', '--target', 'claude', '--dir', dir, '--force']).status, 0);
  assert.doesNotMatch(fs.readFileSync(skillMd, 'utf8'), /local edit/);
});

test('reinstall removes files a previous version shipped, never outside the skill', () => {
  const dir = tmp();
  assert.equal(run(['install', '--target', 'claude', '--dir', dir]).status, 0);
  const skill = path.join(dir, '.claude/skills/medra-flow');
  const manifestFile = path.join(skill, '.medra-skills.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.mkdirSync(path.join(skill, 'old'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'old', 'gone.md'), 'x');
  const outside = path.join(dir, 'keep.txt');
  fs.writeFileSync(outside, 'x');
  manifest.files['old/gone.md'] = 'whatever';
  manifest.files['../../../keep.txt'] = 'whatever';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.equal(run(['install', '--target', 'claude', '--dir', dir]).status, 0);
  assert.ok(!fs.existsSync(path.join(skill, 'old')));
  assert.ok(fs.existsSync(outside));
});

test('usage errors exit 2', () => {
  assert.equal(run(['install']).status, 2);
  assert.equal(run(['install', '--target', 'nope']).status, 2);
  assert.equal(run(['install', 'no-such-skill', '--target', 'claude', '--dir', tmp()]).status, 2);
  assert.equal(run(['frobnicate']).status, 2);
});

test('--version prints the package version', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' }).trim(), version);
});
