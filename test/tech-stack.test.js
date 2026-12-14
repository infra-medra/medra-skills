import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadTechnologies } from '../lib/tech/registry/catalog.js';
import { loadSources } from '../lib/tech/registry/sources.js';
import { detectStack, recommend } from '../lib/tech/stack/detect.js';
import { exportProfile, importProfile, loadProfiles, saveProfile, validateProfile } from '../lib/tech/stack/profiles.js';
import { globToRegExp } from '../lib/tech/util.js';
import { isolatedEnv, runCli, tmp, writeTree } from './helpers/tech-fixture.js';

const ctxFor = (projectRoot) => ({ projectRoot, env: isolatedEnv() });
const techsOf = (ctx) => loadTechnologies(ctx);
const detect = (files) => {
  const dir = tmp('stack-');
  writeTree(dir, files);
  const ctx = ctxFor(dir);
  return { dir, ctx, found: detectStack(dir, techsOf(ctx)) };
};
const ids = (found) => Object.fromEntries(found.map((d) => [d.tech, d.confidence]));

test('glob braces', () => {
  assert.ok(globToRegExp('**/{docker-compose,compose}.{yml,yaml}').test('ops/compose.yaml'));
  assert.ok(!globToRegExp('**/{docker-compose,compose}.{yml,yaml}').test('ops/compose.json'));
});

test('.NET + Angular enterprise repo: SDK, packages, config files, evidence', () => {
  const { found } = detect({
    'App.sln': '',
    'src/Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="9" /><PackageReference Include="OpenTelemetry.Extensions.Hosting" Version="1" /></ItemGroup></Project>',
    'web/angular.json': '{}',
    'web/package.json': JSON.stringify({ dependencies: { '@angular/core': '19' }, devDependencies: { typescript: '5', jest: '29' } }),
    'docker-compose.yml': 'services:\n  cache:\n    image: redis:7\n',
    'node_modules/react/package.json': JSON.stringify({ name: 'react' }),
  });
  const d = ids(found);
  for (const t of ['dotnet', 'csharp', 'aspnetcore', 'efcore', 'sqlserver', 'angular', 'typescript', 'opentelemetry', 'unit-testing', 'docker']) assert.equal(d[t], 'high', t);
  assert.equal(d.redis, 'medium', 'compose image only');
  assert.equal(d.react, undefined, 'node_modules is ignored');
  assert.ok(found.find((x) => x.tech === 'aspnetcore').evidence[0].includes('src/Api/Api.csproj'));
});

test('a package.json alone is Node.js (medium), never React or Angular', () => {
  const { found } = detect({ 'package.json': JSON.stringify({ name: 'x', dependencies: { lodash: '4' } }) });
  assert.deepEqual(ids(found), { nodejs: 'medium' });
  const next = ids(detect({ 'package.json': JSON.stringify({ dependencies: { next: '15', react: '19' } }), 'next.config.mjs': '' }).found);
  assert.equal(next.nextjs, 'high');
  assert.equal(next.react, 'high');
});

test('Python FastAPI / Django, JVM, Go, Rust, infra', () => {
  assert.equal(ids(detect({ 'pyproject.toml': '[project]\ndependencies = ["fastapi>=0.110", "psycopg[binary]>=3", "qdrant-client"]\n' }).found).fastapi, 'high');
  const dj = ids(detect({ 'requirements.txt': 'Django==5.1\npytest\n', 'manage.py': '' }).found);
  assert.equal(dj.django, 'high');
  assert.equal(dj['unit-testing'], 'high');
  const jvm = ids(detect({ 'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>' }).found);
  assert.equal(jvm.java, 'high');
  assert.equal(jvm.springboot, 'high');
  const infra = ids(detect({ 'go.mod': 'module x', 'Cargo.toml': '', 'main.tf': '', '.github/workflows/ci.yml': '', 'k8s/app.yaml': 'apiVersion: apps/v1\nkind: Deployment\n' }).found);
  for (const t of ['go', 'rust', 'terraform', 'github-actions']) assert.equal(infra[t], 'high', t);
  assert.equal(infra.kubernetes, 'medium');
});

test('recommend: vetted skills only, gaps listed, suggested related techs, nothing installed', () => {
  const { dir, ctx, found } = detect({ 'api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web" />', 'web/angular.json': '{}' });
  const { sources } = loadSources(ctx);
  const rec = recommend(found, techsOf(ctx), sources);
  assert.ok(rec.skills.some((s) => s.name === 'dotnet-webapi'));
  assert.ok(rec.gaps.includes('angular'));
  assert.ok(!rec.skills.some((s) => s.tech === 'angular'));
  assert.deepEqual(rec.conflicts, []);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['api', 'web'], 'detection writes nothing');
  const low = recommend([{ tech: 'csharp', confidence: 'low' }], techsOf(ctx), sources);
  assert.deepEqual(low.skills, [], 'below --min-confidence is not recommended');
});

test('profiles: built-ins valid; create, edit bumps version, export/import round trip, unknown tech refused', () => {
  const projectRoot = tmp();
  const ctx = ctxFor(projectRoot);
  const techs = techsOf(ctx);
  const all = loadProfiles(ctx);
  for (const id of ['enterprise-dotnet', 'modern-web', 'ai-backend']) assert.deepEqual(validateProfile(all.get(id), techs), [], id);
  const p = saveProfile({ id: 'team', technologies: ['dotnet', 'react'] }, { ctx, techs });
  assert.equal(p.version, '1.0.0');
  assert.throws(() => saveProfile({ id: 'team', technologies: ['dotnet'] }, { ctx, techs }), /already exists/);
  assert.equal(saveProfile({ id: 'team', technologies: ['dotnet'] }, { ctx, techs, force: true }).version, '1.0.1');
  assert.throws(() => saveProfile({ id: 'bad', technologies: ['cobol'] }, { ctx, techs }), /unknown technology/);
  const file = path.join(tmp(), 'team.json');
  fs.writeFileSync(file, JSON.stringify(exportProfile('team', ctx)));
  const other = ctxFor(tmp());
  assert.equal(importProfile(file, { scope: 'project', ctx: other, techs, force: false }).version, '1.0.1');
  assert.equal(loadProfiles(other).get('team').scope, 'project');
});

test('CLI: stack detect/recommend, profile list/show/create', () => {
  const dir = tmp();
  writeTree(dir, { 'api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web" />' });
  const env = isolatedEnv();
  const det = runCli(['stack', 'detect', '--json'], { cwd: dir, env });
  assert.equal(det.code, 0);
  assert.ok(JSON.parse(det.stdout).technologies.some((t) => t.tech === 'aspnetcore'));
  assert.match(runCli(['stack', 'recommend'], { cwd: dir, env }).stdout, /dotnet-webapi/);
  assert.equal(runCli(['stack', 'install-recommended'], { cwd: dir, env }).code, 2, 'agents required');
  assert.match(runCli(['profile', 'list'], { cwd: dir, env }).stdout, /enterprise-dotnet/);
  assert.match(runCli(['profile', 'show', 'ai-backend'], { cwd: dir, env }).stdout, /FastAPI/);
  assert.equal(runCli(['profile', 'create', 'mine', '--tech', 'react,docker'], { cwd: dir, env }).code, 0);
  assert.ok(fs.existsSync(path.join(dir, '.medra-skills/profiles/mine.json')));
  assert.equal(runCli(['stack', 'nope'], { cwd: dir, env }).code, 2);
});
