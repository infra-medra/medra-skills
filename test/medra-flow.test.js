import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const skill = path.join(root, 'catalog-skills', 'medra-flow');
const engine = path.join(skill, 'scripts', 'medra.mjs');
const run = (args) => spawnSync(process.execPath, [engine, ...args], { encoding: 'utf8' });

const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])).sort();

// Templates define the docs format shared with @medra.dev/flow: any drift is a format change.
test('templates are byte-identical to the flow version pinned in docs/templates.lock.json', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'templates.lock.json'), 'utf8'));
  const dir = path.join(skill, 'templates');
  const actual = Object.fromEntries(walk(dir).map((f) => [path.relative(dir, f), crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
  assert.deepEqual(actual, lock.files);
});

test('the skill is self-contained: no imports outside its directory, no dependencies', () => {
  for (const file of walk(path.join(skill, 'scripts')).filter((f) => /\.m?js$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [, spec] of text.matchAll(/(?:import\s[^'"]*|import\(|require\()['"]([^'"]+)['"]/g)) {
      const ok = spec.startsWith('node:') || (spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(skill));
      assert.ok(ok, `${path.relative(root, file)} imports ${spec}`);
    }
  }
});

const markdownLinks = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
  .map((m) => m[1]).filter((href) => !/^[a-z]+:/.test(href));

test('every relative link in SKILL.md and references resolves inside the skill', () => {
  const files = [path.join(skill, 'SKILL.md'), ...walk(path.join(skill, 'references'))];
  for (const file of files) {
    for (const href of markdownLinks(file)) {
      const target = path.resolve(path.dirname(file), href);
      assert.ok(target.startsWith(skill + path.sep), `${path.relative(root, file)} links outside the skill: ${href}`);
      assert.ok(fs.existsSync(target), `${path.relative(root, file)} links to missing ${href}`);
    }
  }
});

test('every reference is reachable from SKILL.md (directly or through another reference)', () => {
  const refs = path.join(skill, 'references');
  const seen = new Set();
  const queue = [path.join(skill, 'SKILL.md')];
  while (queue.length) {
    const file = queue.shift();
    for (const href of markdownLinks(file)) {
      const target = path.resolve(path.dirname(file), href);
      if (target.startsWith(refs + path.sep) && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  const orphans = walk(refs).filter((f) => !seen.has(f)).map((f) => path.relative(skill, f));
  assert.deepEqual(orphans, []);
});

test('SKILL.md and references call only verbs the engine declares (no flow-only verbs)', () => {
  const declared = JSON.parse(run(['--version', '--json']).stdout).verbs;
  for (const file of [path.join(skill, 'SKILL.md'), ...walk(path.join(skill, 'references'))]) {
    // A line that names flow-only helpers to explain them is documentation, not a call.
    const text = fs.readFileSync(file, 'utf8').split('\n').filter((l) => !l.includes('flow-only')).join('\n');
    for (const [, verb] of text.matchAll(/`(?:MEDRA_SUBAGENT=1 )?medra ([a-z][a-z-]*)/g)) {
      assert.ok(declared.includes(verb), `${path.relative(root, file)} uses \`medra ${verb}\`, which the engine does not declare`);
    }
  }
});

test('SKILL.md stays a lean router (< 5 KB: it is reloaded at every phase)', () => {
  const size = fs.statSync(path.join(skill, 'SKILL.md')).size;
  assert.ok(size < 5000, `SKILL.md is ${size} B; move detail into a reference (engine.md or the phase reference)`);
});

test('engine reports version, docs format and its verbs', () => {
  const r = run(['--version', '--json']);
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.format.docs, 1);
  assert.equal(out.format.flow_reference, '2.2.0');
  for (const v of ['init', 'new', 'status', 'validate', 'gate', 'task', 'archive', 'learn']) assert.ok(out.verbs.includes(v), v);
});

test('engine: exit 4 outside a project, exit 2 on usage errors, with flow\'s JSON shape', () => {
  const outside = spawnSync(process.execPath, [engine, 'status', '--json'], { encoding: 'utf8', cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'medra-none-')) });
  assert.equal(outside.status, 4);
  assert.equal(JSON.parse(outside.stdout).ok, false);
  for (const args of [['frobnicate', '--json'], ['status', '--frob', '--json'], ['gate', '--json'], ['task', 'nope', '--json']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(JSON.parse(r.stdout).findings[0].rule, 'usage');
  }
});

test('engine: a scaffold, a refused change and a ratified constitution, without the flow CLI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-engine-'));
  const sh = (args) => spawnSync(process.execPath, [engine, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  assert.equal(sh(['init', '--testing-mode', 'none']).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'docs', 'config-flow.yaml')));
  assert.equal(JSON.parse(sh(['new', 'add-thing']).stdout).findings[0].rule, 'new.constitution');
  fs.writeFileSync(path.join(dir, 'docs', 'constitution.md'), '# Constitution\n\n**Status:** draft\n\n## Articles\n\n### Article I: Tests\n\nEvery change MUST have tests.\n\n**Gate:** Does every requirement have a test?\n**Rationale:** Untested code breaks.\n\n## Amendments\n\n| Version | Date | Change | Source |\n|---|---|---|---|\n');
  assert.equal(sh(['constitution', 'ratify', '--note', 'Initial']).status, 0);
  assert.equal(sh(['new', 'add-thing', '--track', 'fast']).status, 0);
  assert.equal(JSON.parse(sh(['status', 'add-thing']).stdout).gates.proposal.status, 'pending');
});
