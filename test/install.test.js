import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../bin/medra-skills.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'medra-skills.js');
const catalogDir = path.join(root, 'catalog-skills');
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const run = (args, opts = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', ...opts });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'medra-skills-'));
const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])).sort();
const markdownLinks = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
  .map((m) => m[1]).filter((href) => !/^[a-z]+:/.test(href));

const EXPECTED_SKILLS = ['lean-sdd', 'medra-flow', 'medra-review', 'medra-security', 'medra-spec-sync'];

test('list shows all 4 catalog skills', () => {
  const r = run(['list', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const { skills } = JSON.parse(r.stdout);
  assert.deepEqual(skills.map((s) => s.name), EXPECTED_SKILLS);
  for (const s of skills) {
    assert.ok(s.description.length >= 20 && s.description.length <= 1024, `${s.name} description length`);
    assert.equal(s.version, pkgVersion, `${s.name} version`);
  }
});

test('the catalog lives in catalog-skills/, never in a root skills/ or agent skills folder', () => {
  // Agents working on this repo load skills/ and agent skill dirs as their own; published ones must not land there.
  for (const dir of ['skills', '.claude/skills', '.agents/skills', '.github/skills', '.kiro/skills', '.cursor/skills']) {
    const found = fs.existsSync(path.join(root, dir))
      ? fs.readdirSync(path.join(root, dir)).filter((n) => fs.existsSync(path.join(catalogDir, n)))
      : [];
    assert.deepEqual(found, [], `${dir}/ holds catalog skills: ${found.join(', ')}`);
  }
  assert.ok(!fs.existsSync(path.join(root, 'skills')), 'use catalog-skills/ for published skills');
});

test('every catalog skill passes frontmatter, size, zero-dependency and link integrity checks', () => {
  const dirs = fs.readdirSync(catalogDir).filter((d) => fs.statSync(path.join(catalogDir, d)).isDirectory()).sort();
  assert.deepEqual(dirs, EXPECTED_SKILLS);

  for (const dir of dirs) {
    const skillDir = path.join(catalogDir, dir);
    const skillMd = path.join(skillDir, 'SKILL.md');
    const size = fs.statSync(skillMd).size;
    assert.ok(size < 5000, `${dir}/SKILL.md is ${size} B (must be < 5000)`);

    const fm = frontmatter(skillMd);
    assert.equal(fm.name, dir, `${dir}: frontmatter name mismatch`);
    assert.equal(fm.version, pkgVersion, `${dir}: frontmatter version mismatch`);
    assert.ok(fm.description && fm.description.length >= 20 && fm.description.length <= 1024, `${dir}: description length ${fm.description?.length}`);

    const scriptsDir = path.join(skillDir, 'scripts');
    if (fs.existsSync(scriptsDir)) {
      for (const file of walk(scriptsDir).filter((f) => /\.m?js$/.test(f))) {
        const text = fs.readFileSync(file, 'utf8');
        for (const [, spec] of text.matchAll(/(?:import\s[^'"]*|import\(|require\()['"]([^'"]+)['"]/g)) {
          const ok = spec.startsWith('node:') || (spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(skillDir + path.sep));
          assert.ok(ok, `${path.relative(root, file)} imports ${spec}`);
        }
      }
    }

    const refsDir = path.join(skillDir, 'references');
    const docFiles = [skillMd, ...(fs.existsSync(refsDir) ? walk(refsDir) : [])];
    for (const file of docFiles) {
      for (const href of markdownLinks(file)) {
        const target = path.resolve(path.dirname(file), href);
        assert.ok(target.startsWith(skillDir + path.sep), `${path.relative(root, file)} links outside skill: ${href}`);
        assert.ok(fs.existsSync(target), `${path.relative(root, file)} links to missing ${href}`);
      }
    }

    if (fs.existsSync(refsDir)) {
      const seen = new Set();
      const queue = [skillMd];
      while (queue.length) {
        const file = queue.shift();
        for (const href of markdownLinks(file)) {
          const target = path.resolve(path.dirname(file), href);
          if (target.startsWith(refsDir + path.sep) && !seen.has(target)) {
            seen.add(target);
            queue.push(target);
          }
        }
      }
      const orphans = walk(refsDir).filter((f) => !seen.has(f)).map((f) => path.relative(skillDir, f));
      assert.deepEqual(orphans, [], `${dir}: orphan references: ${orphans.join(', ')}`);
    }
  }
});

test('install copies skills into claude, antigravity, agents, codex, cursor, copilot, kiro and --dest', () => {
  const dir = tmp();
  const r = run(['install', 'medra-flow', '--target', 'claude,antigravity,codex,cursor,copilot,kiro', '--dir', dir, '--json']);
  assert.equal(r.status, 0, r.stderr);
  for (const base of ['.claude/skills', '.agents/skills', '.cursor/skills', '.github/skills', '.kiro/skills']) {
    const skill = path.join(dir, base, 'medra-flow');
    assert.ok(fs.existsSync(path.join(skill, 'SKILL.md')), `${base} missing SKILL.md`);
    assert.ok(fs.existsSync(path.join(skill, 'templates', 'proposal', 'template.md')));
    const manifest = JSON.parse(fs.readFileSync(path.join(skill, '.medra-skills.json'), 'utf8'));
    assert.equal(manifest.skill, 'medra-flow');
    assert.equal(manifest.package_version, pkgVersion);
    assert.ok(manifest.files['SKILL.md']);
  }

  const customDest = path.join(dir, 'custom-skills');
  const destRes = run(['install', 'medra-review', '--dest', customDest, '--json']);
  assert.equal(destRes.status, 0, destRes.stderr);
  assert.ok(fs.existsSync(path.join(customDest, 'medra-review', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(customDest, 'medra-review', 'scripts', 'diff-pack.mjs')));
});

test('reinstall replaces its own files, refuses edited current or stale files without --force', () => {
  const dir = tmp();
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]).status, 0);
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]).status, 0, 'unchanged files are replaceable');

  const skillDir = path.join(dir, '.claude/skills/medra-flow');
  const skillMd = path.join(skillDir, 'SKILL.md');
  fs.appendFileSync(skillMd, '\nlocal edit\n');
  const refused = run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--force/);
  assert.match(fs.readFileSync(skillMd, 'utf8'), /local edit/);
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir, '--force']).status, 0);
  assert.doesNotMatch(fs.readFileSync(skillMd, 'utf8'), /local edit/);

  // Regression: locally edited stale file (tracked in previous manifest, removed in new version) must NOT be deleted without --force.
  const manifestFile = path.join(skillDir, '.medra-skills.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const stalePath = path.join(skillDir, 'old-stale.md');
  fs.writeFileSync(stalePath, 'edited by user');
  manifest.files['old-stale.md'] = '0'.repeat(64);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const refusedStale = run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]);
  assert.equal(refusedStale.status, 1);
  assert.match(refusedStale.stderr, /old-stale\.md/);
  assert.ok(fs.existsSync(stalePath), 'edited stale file preserved on refusal');
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir, '--force']).status, 0);
  assert.ok(!fs.existsSync(stalePath), 'edited stale file removed with --force');
});

test('reinstall removes unmodified files a previous version shipped, never outside the skill', () => {
  const dir = tmp();
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]).status, 0);
  const skill = path.join(dir, '.claude/skills/medra-flow');
  const manifestFile = path.join(skill, '.medra-skills.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.mkdirSync(path.join(skill, 'old'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'old', 'gone.md'), 'x');
  const { createHash } = awaitCrypto();
  const hashOfX = createHash('sha256').update('x').digest('hex');
  const outside = path.join(dir, 'keep.txt');
  fs.writeFileSync(outside, 'x');
  manifest.files['old/gone.md'] = hashOfX;
  manifest.files['../../../keep.txt'] = hashOfX;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]).status, 0);
  assert.ok(!fs.existsSync(path.join(skill, 'old')));
  assert.ok(fs.existsSync(outside));
});

function awaitCrypto() {
  return { createHash: (alg) => ({ update: (v) => ({ digest: (enc) => execSyncHash(alg, v, enc) }) }) };
}
function execSyncHash(alg, v) {
  return execFileSync(process.execPath, ['-e', `const c=require('crypto');process.stdout.write(c.createHash('${alg}').update(${JSON.stringify(v)}).digest('hex'))`], { encoding: 'utf8' });
}

test('uninstall removes clean installs (copilot, kiro) and protects edited/untracked files without --force', () => {
  const dir = tmp();
  assert.equal(run(['install', 'medra-review', 'medra-security', '--target', 'copilot,kiro', '--dir', dir]).status, 0);
  assert.equal(run(['uninstall', 'medra-review', '--target', 'copilot', '--dir', dir, '--json']).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.github/skills/medra-review')));
  assert.ok(fs.existsSync(path.join(dir, '.github/skills/medra-security/SKILL.md')));

  // Edited tracked file refuses uninstall without --force
  const kiroSkillMd = path.join(dir, '.kiro/skills/medra-review/SKILL.md');
  fs.appendFileSync(kiroSkillMd, '\nlocal change\n');
  const refEdit = run(['uninstall', 'medra-review', '--target', 'kiro', '--dir', dir]);
  assert.equal(refEdit.status, 1);
  assert.match(refEdit.stderr, /--force/);
  assert.ok(fs.existsSync(kiroSkillMd));

  // Untracked file refuses uninstall without --force
  const copilotSecDir = path.join(dir, '.github/skills/medra-security');
  fs.writeFileSync(path.join(copilotSecDir, 'custom.txt'), 'keep me');
  const refUntracked = run(['uninstall', 'medra-security', '--target', 'copilot', '--dir', dir]);
  assert.equal(refUntracked.status, 1);
  assert.match(refUntracked.stderr, /custom\.txt/);

  // --force removes cleanly
  assert.equal(run(['uninstall', 'medra-review', '--target', 'kiro', '--dir', dir, '--force']).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.kiro/skills/medra-review')));
  assert.equal(run(['uninstall', 'medra-security', '--target', 'copilot', '--dir', dir, '--force']).status, 0);
  assert.ok(!fs.existsSync(copilotSecDir));

  // Explicit uninstall of non-installed skill exits 1; uninstall-all on empty base exits 0
  assert.equal(run(['uninstall', 'medra-review', '--target', 'copilot', '--dir', dir]).status, 1);
  assert.equal(run(['uninstall', '--target', 'copilot', '--dir', dir]).status, 0);
});

test('status and doctor report up-to-date, outdated, modified, unmanaged and deduplicate shared target paths', () => {
  const nodeOk = Number(process.versions.node.split('.')[0]) >= 20;
  const dir = tmp();
  assert.equal(run(['install', 'medra-flow', '--target', 'claude,antigravity,copilot,kiro', '--dir', dir]).status, 0);

  // Clean state: doctor exits 0 on Node >= 20 (1 on Node < 20) and deduplicates .agents/skills across antigravity/agents/codex
  const docClean = run(['doctor', '--dir', dir, '--json']);
  assert.equal(docClean.status, nodeOk ? 0 : 1, docClean.stderr);
  const cleanJson = JSON.parse(docClean.stdout);
  assert.equal(cleanJson.ok, nodeOk);
  assert.equal(cleanJson.node.ok, nodeOk);
  assert.equal(cleanJson.skills.length, 4);
  assert.ok(cleanJson.skills.every((s) => s.status === 'up-to-date'));
  const agentsEntry = cleanJson.skills.find((s) => s.path.endsWith(path.join('.agents', 'skills', 'medra-flow')));
  assert.ok(agentsEntry && agentsEntry.target.includes('antigravity') && agentsEntry.target.includes('codex'));

  // Outdated manifest version: status reports outdated, doctor does not fail because of version drift alone
  const kiroManifestPath = path.join(dir, '.kiro/skills/medra-flow/.medra-skills.json');
  const km = JSON.parse(fs.readFileSync(kiroManifestPath, 'utf8'));
  km.package_version = '0.0.1';
  fs.writeFileSync(kiroManifestPath, JSON.stringify(km));
  const stOutdated = JSON.parse(run(['status', '--target', 'kiro', '--dir', dir, '--json']).stdout);
  assert.equal(stOutdated.skills[0].status, 'outdated');
  assert.equal(run(['doctor', '--target', 'kiro', '--dir', dir]).status, nodeOk ? 0 : 1);

  // Modified file: status reports modified, doctor exits 1
  fs.appendFileSync(path.join(dir, '.claude/skills/medra-flow/SKILL.md'), '\nedited\n');
  const docMod = run(['doctor', '--target', 'claude', '--dir', dir, '--json']);
  assert.equal(docMod.status, 1);
  const modJson = JSON.parse(docMod.stdout);
  assert.equal(modJson.ok, false);
  assert.equal(modJson.skills[0].status, 'modified');
  assert.deepEqual(modJson.skills[0].modified, ['SKILL.md']);

  // Unmanaged install (SKILL.md present, no manifest): doctor exits 1
  const copilotRev = path.join(dir, '.github/skills/medra-review');
  fs.mkdirSync(copilotRev, { recursive: true });
  fs.writeFileSync(path.join(copilotRev, 'SKILL.md'), '---\nname: medra-review\ndescription: x\n---\n');
  const docUnm = run(['doctor', '--target', 'copilot', '--dir', dir, '--json']);
  assert.equal(docUnm.status, 1);
  const unmJson = JSON.parse(docUnm.stdout);
  assert.equal(unmJson.skills.find((s) => s.skill === 'medra-review').status, 'unmanaged');
});

test('usage errors exit 2 including unknown flags; -h and -v exit 0', () => {
  assert.equal(run(['install']).status, 2);
  assert.equal(run(['uninstall']).status, 2);
  assert.equal(run(['install', '--target', 'nope']).status, 2);
  assert.equal(run(['install', 'no-such-skill', '--target', 'claude', '--dir', tmp()]).status, 2);
  assert.equal(run(['install', '--target', 'claude', '--forse']).status, 2);
  assert.equal(run(['list', '-x']).status, 2);
  assert.equal(run(['list', '--json=yes']).status, 2);
  assert.equal(run(['frobnicate']).status, 2);
  assert.equal(run(['-h']).status, 0);
  const v = run(['-v']);
  assert.equal(v.status, 0);
  assert.equal(v.stdout.trim(), pkgVersion);
});

test('frontmatter parses folded (>-) and literal (|) multiline scalars', () => {
  const dir = tmp();
  const file = path.join(dir, 'SKILL.md');
  fs.writeFileSync(file, [
    '---',
    'name: demo-skill',
    'description: >-',
    '  First line of description',
    '  continued on second line.',
    'notes: |',
    '  line A',
    '  line B',
    'version: "0.1.2"',
    '---',
    '# Body',
  ].join('\n'));
  const fm = frontmatter(file);
  assert.equal(fm.name, 'demo-skill');
  assert.equal(fm.description, 'First line of description continued on second line.');
  assert.equal(fm.notes, 'line A\nline B');
  assert.equal(fm.version, '0.1.2');
});

test('copilot: install adds the skill\'s own instructions file, never edits the user\'s, and uninstall removes it', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.github'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'copilot-instructions.md'), '# Mine\n');
  assert.equal(run(['install', 'medra-flow', '--target', 'copilot', '--dir', dir]).status, 0);
  const file = path.join(dir, '.github', 'instructions', 'medra-flow.instructions.md');
  assert.match(fs.readFileSync(file, 'utf8'), /\/medra-flow/);
  assert.equal(fs.readFileSync(path.join(dir, '.github', 'copilot-instructions.md'), 'utf8'), '# Mine\n', 'the user\'s instructions are untouched');
  assert.ok(!fs.existsSync(path.join(dir, '.github', 'skills', 'medra-flow', 'integrations')), 'integration sources are not copied into the skill');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.github', 'skills', 'medra-flow', '.medra-skills.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.integrations), ['../../instructions/medra-flow.instructions.md'], 'relative to the skill, so a moved checkout still matches');
  // Other targets get no instructions file.
  assert.equal(run(['install', 'medra-flow', '--target', 'claude', '--dir', dir]).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.claude', 'instructions')));
  // A foreign file of the same name is never replaced without --force.
  const other = tmp();
  fs.mkdirSync(path.join(other, '.github', 'instructions'), { recursive: true });
  fs.writeFileSync(path.join(other, '.github', 'instructions', 'medra-flow.instructions.md'), 'mine\n');
  assert.equal(run(['install', 'medra-flow', '--target', 'copilot', '--dir', other]).status, 1);
  // An edited instructions file shows as modified and blocks a plain uninstall.
  fs.appendFileSync(file, 'edit\n');
  assert.match(run(['status', '--target', 'copilot', '--dir', dir]).stdout, /modified/);
  assert.equal(run(['uninstall', 'medra-flow', '--target', 'copilot', '--dir', dir]).status, 1);
  assert.equal(run(['uninstall', 'medra-flow', '--target', 'copilot', '--dir', dir, '--force']).status, 0);
  assert.ok(!fs.existsSync(file));
  assert.ok(fs.existsSync(path.join(dir, '.github', 'copilot-instructions.md')));
});
