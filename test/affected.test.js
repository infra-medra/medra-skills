import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-flow', 'scripts', 'lib');
const { affectedPlan } = await import(path.join(lib, 'affected.js'));

const csproj = (refs = [], test = false) => `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>${test ? '<PackageReference Include="xunit.v3" />' : ''}${refs.map((r) => `<ProjectReference Include="${r}" />`).join('')}</ItemGroup></Project>`;
const TESTING = {
  mode: 'tdd', command: 'FULL ALL', checks: [],
  affected: [
    { root: 'back', strategy: 'dotnet', full: 'FULL BACK', also: [{ paths: ['.github/**'], owner: 'Delivery.Tests' }] },
    { root: 'front', strategy: 'angular', full: 'FULL FRONT' },
  ],
};

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-affected-'));
  const put = (f, text = '') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  put('back/src/Domain/Domain.csproj', csproj());
  put('back/src/App/App.csproj', csproj(['..\\Domain\\Domain.csproj']));
  put('back/src/Other/Other.csproj', csproj());
  put('back/tests/App.Tests/App.Tests.csproj', csproj(['..\\..\\src\\App\\App.csproj'], true));
  put('back/tests/Other.Tests/Other.Tests.csproj', csproj(['..\\..\\src\\Other\\Other.csproj'], true));
  put('back/tests/Delivery.Tests/Delivery.Tests.csproj', csproj([], true));
  put('back/tests/Delivery.Tests/Fixtures/Clean/Clean.csproj', csproj());
  put('back/Directory.Build.props', '<Project />');
  put('front/angular.json', JSON.stringify({ projects: {
    admin: { root: 'projects/admin', projectType: 'application', architect: { build: {}, test: {} } },
    login: { root: 'projects/login', projectType: 'application', architect: { build: {}, test: {} } },
    shared: { root: 'projects/shared', projectType: 'library', architect: { test: {} } },
  } }));
  put('front/tsconfig.json', JSON.stringify({ compilerOptions: { paths: { shared: ['./projects/shared/src/public-api.ts'] } } }));
  put('front/projects/admin/src/main.ts', "import { x } from 'shared';\n");
  put('front/projects/login/src/main.ts', "import { y } from 'shared/forms';\n");
  put('front/projects/shared/src/public-api.ts', 'export const x = 1;\n');
  put('.github/workflows/ci.yml', 'name: ci\n');
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: root, stdio: 'ignore' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
  return { root, base, put, plan: (testing = TESTING) => affectedPlan(root, base, testing) };
}
const names = (w) => w.projects.map((p) => p.name);

test('not configured: no plan, the suite stays as it is', () => {
  const r = repo();
  assert.equal(affectedPlan(r.root, r.base, { mode: 'tdd', command: 'x', checks: [] }), null);
});

test('dotnet: a library change selects the test projects that reach it, through the reference graph', () => {
  const r = repo();
  r.put('back/src/Domain/Entity.cs', 'class E {}');
  const p = r.plan();
  assert.equal(p.scope, 'affected');
  assert.deepEqual(names(p.workspaces[0]), ['App.Tests']);
  assert.equal(p.workspaces[1].scope, 'none');
  assert.deepEqual(p.commands, ['cd back && dotnet test --project tests/App.Tests']);
});

test('dotnet: a test-only change selects only its own project', () => {
  const r = repo();
  r.put('back/tests/Other.Tests/Case.cs', 'class C {}');
  assert.deepEqual(names(r.plan().workspaces[0]), ['Other.Tests']);
});

test('dotnet: a fixture project nested in a test project counts for the test project too', () => {
  const r = repo();
  r.put('back/tests/Delivery.Tests/Fixtures/Clean/Query.cs', 'class Q {}');
  assert.deepEqual(names(r.plan().workspaces[0]), ['Delivery.Tests']);
});

test('dotnet: a build-wide file runs that workspace\'s full suite and leaves the other one narrow', () => {
  const r = repo();
  r.put('back/Directory.Build.props', '<Project><!-- changed --></Project>');
  r.put('front/projects/admin/src/app.ts', 'export {};\n');
  const p = r.plan();
  assert.equal(p.workspaces[0].scope, 'full');
  assert.match(p.reasons[0], /Directory\.Build\.props/);
  assert.ok(p.commands.includes('FULL BACK'));
  assert.ok(p.commands.some((c) => c.includes('ng test admin')));
  assert.ok(!p.commands.includes('FULL ALL'));
});

test('angular: a change in a shared library selects every project that imports it, test, lint and build', () => {
  const r = repo();
  r.put('front/projects/shared/src/public-api.ts', 'export const x = 2;\n');
  const p = r.plan();
  assert.deepEqual(names(p.workspaces[1]), ['admin', 'login', 'shared']);
  assert.deepEqual(p.commands.filter((c) => c.includes('ng ')).map((c) => c.replace(/^.*ng /, '')), ['test admin --watch=false', 'test login --watch=false', 'test shared --watch=false', 'build admin', 'build login']);
  assert.ok(p.commands.some((c) => /eslint projects\/shared\/src\/public-api\.ts$/.test(c)));
  assert.equal(p.workspaces[0].scope, 'none');
});

test('angular: a change in one application selects only that application', () => {
  const r = repo();
  r.put('front/projects/login/src/app.ts', 'export {};\n');
  assert.deepEqual(names(r.plan().workspaces[1]), ['login']);
});

test('`also` pins a file outside the workspace to one of its projects', () => {
  const r = repo();
  r.put('.github/workflows/ci.yml', 'name: changed\n');
  const p = r.plan();
  assert.equal(p.scope, 'affected');
  assert.deepEqual(names(p.workspaces[0]), ['Delivery.Tests']);
});

test('a file no workspace owns falls back to the full suite', () => {
  const r = repo();
  r.put('scripts/deploy.sh', 'echo\n');
  const p = r.plan();
  assert.equal(p.scope, 'full');
  assert.deepEqual(p.commands, ['FULL ALL']);
  assert.match(p.reasons[0], /outside every workspace/);
});

test('a file under a workspace with no project falls back to that workspace\'s full suite', () => {
  const r = repo();
  r.put('back/Solution.slnx', '<x/>');
  const p = r.plan();
  assert.equal(p.workspaces[0].scope, 'full');
  assert.deepEqual(p.commands, ['FULL BACK']);
});

test('a workspace without a "full" command widens the whole plan, never leaves a gap', () => {
  const r = repo();
  r.put('back/Solution.slnx', '<x/>');
  const p = r.plan({ ...TESTING, affected: [{ root: 'back', strategy: 'dotnet' }] });
  assert.equal(p.scope, 'full');
  assert.deepEqual(p.commands, ['FULL ALL']);
});

test('documentation-only changes need no tests', () => {
  const r = repo();
  r.put('README.md', '# hi');
  const p = r.plan();
  assert.equal(p.scope, 'none');
  assert.deepEqual(p.commands, []);
  assert.equal(p.ignored, 1);
});

test('files the agents and this tool keep in their own directories are never code under test; testing.ignore adds to that', () => {
  const r = repo();
  r.put('.claude/skills/medra-flow/SKILL.md', 'x');
  r.put('.medra-skills/audit.log.jsonl', '{}');
  assert.equal(r.plan().scope, 'none');
  r.put('scripts/gen.sh', 'echo\n');
  assert.equal(r.plan().scope, 'full');
  assert.equal(r.plan({ ...TESTING, ignore: ['scripts/**'] }).scope, 'none', 'a configured ignore is added to the defaults, not a replacement');
});

test('no usable diff base: full suite', () => {
  const r = repo();
  assert.equal(affectedPlan(r.root, 'none', TESTING).scope, 'full');
});

test('a malformed workspace entry: full suite, with the reason', () => {
  const r = repo();
  const p = r.plan({ ...TESTING, affected: [{ root: 'back', strategy: 'gradle' }] });
  assert.equal(p.scope, 'full');
  assert.match(p.reasons[0], /strategy/);
});

test('testing.checks always run beside the selected commands', () => {
  const r = repo();
  r.put('back/tests/Other.Tests/Case.cs', 'class C {}');
  const p = r.plan({ ...TESTING, checks: ['npm run audit'] });
  assert.deepEqual(p.commands, ['cd back && dotnet test --project tests/Other.Tests', 'npm run audit']);
});
