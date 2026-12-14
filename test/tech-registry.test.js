import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseFrontmatter } from '../bin/medra-skills.js';
import { findTechnology, loadTechnologies, searchTechnologies } from '../lib/tech/registry/catalog.js';
import { parseSpec, resolveSpec } from '../lib/tech/registry/resolve.js';
import { addSource, listSourceSkills, loadSources, readSkillFiles, removeSource } from '../lib/tech/registry/sources.js';
import { contentHash, globToRegExp, isValidSkillName } from '../lib/tech/util.js';
import { gitRepo, isolatedEnv, runCli, skillMd, tmp, writeTree } from './helpers/tech-fixture.js';

test('frontmatter: plain multi-line scalars and one-level maps (Vercel style) parse', () => {
  const fm = parseFrontmatter('---\nname: x\ndescription:\n  line one\n  line two\nlicense: MIT\nmetadata:\n  author: vercel\n  version: \'1.0.0\'\n---\nbody');
  assert.equal(fm.description, 'line one line two');
  assert.deepEqual(fm.metadata, { author: 'vercel', version: '1.0.0' });
  assert.equal(fm.license, 'MIT');
  assert.equal(parseFrontmatter('---\ndescription: a\n  b\n---\n').description, 'a b');
});

test('skill names and globs follow the Agent Skills spec', () => {
  for (const ok of ['a', 'abc', 'a-b', 'dotnet-webapi', 'x1']) assert.ok(isValidSkillName(ok), ok);
  for (const bad of ['', '-a', 'a-', 'a--b', 'A', 'a_b', 'a.b', 'x'.repeat(65), '../x']) assert.ok(!isValidSkillName(bad), bad);
  assert.ok(globToRegExp('plugins/*/skills/*/SKILL.md').test('plugins/p/skills/s/SKILL.md'));
  assert.ok(!globToRegExp('plugins/*/skills/*/SKILL.md').test('plugins/p/skills/s/n/SKILL.md'));
  assert.ok(globToRegExp('**/SKILL.md').test('SKILL.md'));
  assert.ok(globToRegExp('**/SKILL.md').test('a/b/SKILL.md'));
});

test('content hash is order-independent and changes with any byte or path', () => {
  const a = [{ rel: 'SKILL.md', content: Buffer.from('x') }, { rel: 'r/a.md', content: Buffer.from('y') }];
  assert.equal(contentHash(a), contentHash([...a].reverse()));
  assert.notEqual(contentHash(a), contentHash([{ ...a[0] }, { rel: 'r/b.md', content: Buffer.from('y') }]));
  assert.notEqual(contentHash(a), contentHash([{ ...a[0] }, { rel: 'r/a.md', content: Buffer.from('z') }]));
  assert.match(contentHash(a), /^sha256:[0-9a-f]{64}$/);
});

test('built-in catalog: every technology is well formed and references a built-in source', () => {
  const techs = loadTechnologies({ projectRoot: tmp(), env: isolatedEnv() });
  const { sources } = loadSources({ projectRoot: tmp(), env: isolatedEnv() });
  assert.ok(techs.size >= 100);
  for (const t of techs.values()) {
    assert.match(t.id, /^[a-z0-9-]+$/);
    assert.ok([1, 2, 3].includes(t.priority), t.id);
    for (const s of t.skills) {
      assert.ok(sources.has(s.source), `${t.id} → unknown source ${s.source}`);
      assert.notEqual(sources.get(s.source).type, 'index');
      assert.ok(!s.path.includes('..') && !s.path.startsWith('/'), s.path);
    }
  }
  for (const s of sources.values()) assert.equal(s.scope, 'builtin');
  assert.equal(findTechnology('ASP.NET', techs).id, 'aspnetcore');
  assert.equal(findTechnology('k8s', techs).id, 'kubernetes');
  assert.equal(searchTechnologies('react', techs)[0].id, 'react');
  assert.deepEqual(findTechnology('angular', techs).skills, [], 'gaps stay empty, never invented');
});

test('git source: lists skills at a pinned commit, reads files with modes, never checks out', () => {
  const repo = gitRepo({
    'skills/alpha/SKILL.md': skillMd('alpha'),
    'skills/alpha/scripts/run.sh': { content: '#!/bin/sh\necho hi\n', mode: 0o755 },
    'skills/renamed-folder/SKILL.md': skillMd('beta'),
    'skills/bad/SKILL.md': '---\nname: Bad_Name\n---\n',
    'docs/SKILL.md': skillMd('not-matched'),
  });
  const env = isolatedEnv();
  const projectRoot = tmp();
  addSource({ id: 'fx', type: 'git', url: repo.url, skill_globs: ['skills/*/SKILL.md'], trust: 'vendor' }, { projectRoot, env });
  const src = loadSources({ projectRoot, env }).sources.get('fx');
  assert.equal(src.trust, 'community', 'user-added sources can never claim vendor trust');
  const { revision, skills } = listSourceSkills(src, { env });
  assert.equal(revision, repo.commit);
  assert.deepEqual(skills.map((s) => s.name).sort(), ['Bad_Name', 'alpha', 'beta']);
  assert.ok(!skills.find((s) => s.name === 'Bad_Name').valid);
  assert.match(skills.find((s) => s.name === 'beta').warnings[0], /installed as beta/);
  const files = readSkillFiles(src, revision, 'skills/alpha', { env });
  assert.deepEqual(files.map((f) => [f.rel, f.kind]), [['SKILL.md', 'file'], ['scripts/run.sh', 'executable']]);
  // A later commit does not change what the pinned revision returns.
  repo.commitFiles({ 'skills/alpha/SKILL.md': skillMd('alpha', 'Changed description of alpha for the pin test.') });
  assert.equal(readSkillFiles(src, revision, 'skills/alpha', { env })[0].content.toString(), skillMd('alpha'));
  assert.ok(!fs.existsSync(path.join(env.MEDRA_SKILLS_HOME, 'cache', 'git', 'skills')), 'bare cache, no working tree');
  removeSource('fx', { projectRoot, env });
  assert.ok(!loadSources({ projectRoot, env }).sources.has('fx'));
});

test('local source and spec resolution', () => {
  const dir = tmp();
  writeTree(dir, { 'one/SKILL.md': skillMd('one'), 'two/SKILL.md': skillMd('two'), 'two/ref.md': 'x' });
  const env = isolatedEnv();
  const projectRoot = tmp();
  addSource({ id: 'mine', type: 'local', path: dir }, { projectRoot, env });
  const { sources } = loadSources({ projectRoot, env });
  assert.equal(sources.get('mine').trust, 'private');
  const techs = loadTechnologies({ projectRoot, env });
  assert.deepEqual(parseSpec('dotnet'), { kind: 'tech', query: 'dotnet' });
  assert.deepEqual(parseSpec('mine/two'), { kind: 'skill', source: 'mine', name: 'two' });
  assert.deepEqual(parseSpec('mine:two/'), { kind: 'path', source: 'mine', path: 'two' });
  assert.deepEqual(resolveSpec('mine/two', { techs, sources, env }).refs, [{ source: 'mine', path: 'two', name: 'two' }]);
  assert.equal(resolveSpec('aspnetcore', { techs, sources, env }).refs[0].name, 'dotnet-webapi');
  assert.throws(() => resolveSpec('mine:../etc', { techs, sources, env }), /invalid skill path/);
  assert.throws(() => resolveSpec('mine/nope', { techs, sources, env }), /not found/);
  assert.throws(() => addSource({ id: 'evil', type: 'git', url: '--upload-pack=touch /tmp/x' }, { projectRoot, env }), /invalid source location/);
  assert.throws(() => addSource({ id: 'evil2', type: 'git', url: 'ext::sh -c touch' }, { projectRoot, env }), /ext::/);
  assert.throws(() => addSource({ id: 'mine', type: 'local', path: dir }, { projectRoot, env }), /already defined/);
});

test('CLI: tech list/search/info/sources work offline; bundled commands are unchanged and create no state', () => {
  const env = isolatedEnv();
  const cwd = tmp();
  const list = runCli(['tech', 'list'], { cwd, env });
  assert.equal(list.code, 0);
  assert.match(list.stdout, /technologies have at least one vetted skill/);
  const search = runCli(['tech', 'search', 'spring', '--json'], { cwd, env });
  assert.equal(JSON.parse(search.stdout).technologies[0].id, 'springboot');
  assert.match(runCli(['tech', 'info', 'csharp'], { cwd, env }).stdout, /dotnet-skills\/csharp-expert/);
  assert.equal(runCli(['tech', 'nope'], { cwd, env }).code, 2);
  assert.equal(runCli(['tech', 'list', '--bogus'], { cwd, env }).code, 2);
  assert.equal(runCli(['stack', 'detect'], { cwd, env }).code, 0, 'stack detect is read-only and needs no setup');

  const help = runCli(['-h'], { cwd, env });
  assert.match(help.stdout, /^medra-skills <command>\n\n {2}list {35}List the skills in this package/);
  assert.match(help.stdout, /tech \| stack \| profile/);
  for (const args of [['list'], ['status'], ['doctor'], ['-v']]) runCli(args, { cwd, env });
  assert.ok(!fs.existsSync(path.join(cwd, '.medra-skills')), 'bundled commands create no tech state');
  assert.ok(!fs.existsSync(env.MEDRA_SKILLS_HOME), 'bundled commands create no global tech state');
});
