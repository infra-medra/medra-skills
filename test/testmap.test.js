import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-flow', 'scripts', 'lib');
const { parseCobertura, toRanges, classesFromList, groupsOf, buildMap, writeMap, loadMap, declarations } = await import(path.join(lib, 'testmap.js'));
const { affectedPlan } = await import(path.join(lib, 'affected.js'));

const cobertura = (root, files) => `<?xml version="1.0"?><coverage><packages><package><classes>${files.map(([f, lines]) => `<class name="C" filename="${f.startsWith('/') ? f : `${root}/${f}`}"><lines>${lines.map(([n, h]) => `<line number="${n}" hits="${h}"/>`).join('')}</lines></class>`).join('')}</classes></package></packages></coverage>`;

test('cobertura: keeps executed lines of files inside the repository only, as ranges', () => {
  const root = '/work/repo';
  const xml = cobertura(root, [
    ['src/A.cs', [[1, 3], [2, 1], [3, 1], [4, 0], [7, 2]]],
    ['/_/src/Docker.cs', [[1, 5]]],
    ['src/obj/Debug/Gen.g.cs', [[1, 1]]],
    ['src/B.cs', [[1, 0]]],
  ]);
  assert.deepEqual(parseCobertura(xml, root), { 'src/A.cs': [[1, 3], [7, 7]] });
  assert.deepEqual(toRanges([5, 1, 2, 3, 9]), [[1, 3], [5, 5], [9, 9]]);
});

test('groups: classes come from the listed test names, namespaces from the classes, and they partition the tests', () => {
  const out = `Discovering...\nDiscovered 5 tests in assembly - x\n  App.Tests.A.One\n  App.Tests.A.Two(x: 1)\n  App.Tests.Sub.B.Three\n  App.Tests.Sub.B.Four\n  App.Tests.C.Five\nDiscovered 5 tests.\n`;
  assert.deepEqual(classesFromList(out), { 'App.Tests.A': 2, 'App.Tests.Sub.B': 2, 'App.Tests.C': 1 });
  assert.deepEqual(groupsOf(classesFromList(out), 'namespace').map((g) => [g.id, g.tests]).sort(), [['App.Tests', 3], ['App.Tests.Sub', 2]]);
  assert.equal(groupsOf(classesFromList(out), 'class').length, 3);
});

test('declarations: the namespace and classes a C# file declares', () => {
  assert.deepEqual(declarations('namespace App.Tests.Sub;\n\npublic sealed class FooTests\n{\n}\ninternal class Bar {}'), { namespace: 'App.Tests.Sub', classes: ['FooTests', 'Bar'] });
});

// ---------------------------------------------------------------- a repository with a mapped test project

const csproj = (refs = [], isTest = false) => `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>${isTest ? '<PackageReference Include="xunit.v3" />' : ''}${refs.map((r) => `<ProjectReference Include="${r}" />`).join('')}</ItemGroup></Project>`;
const lines = (n) => Array.from({ length: n }, (_, i) => `// line ${i + 1}`).join('\n') + '\n';

function repo({ built = true, builtAt, dirty = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-testmap-'));
  const put = (f, text = '') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: root, encoding: 'utf8' }).trim();
  put('back/src/Lib/Lib.csproj', csproj());
  put('back/src/Lib/Orders.cs', lines(40));
  put('back/src/Lib/Billing.cs', lines(40));
  put('back/src/Lib/Unused.cs', lines(10));
  put('back/tests/App.Tests/App.Tests.csproj', csproj(['..\\..\\src\\Lib\\Lib.csproj'], true));
  put('back/tests/App.Tests/Orders/OrderTests.cs', 'namespace App.Tests.Orders;\npublic class OrderTests {}\n' + lines(20));
  put('back/tests/App.Tests/Billing/BillTests.cs', 'namespace App.Tests.Billing;\npublic class BillTests {}\n' + lines(20));
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  const listed = `Discovered 4 tests in assembly - x\n  App.Tests.Orders.OrderTests.A\n  App.Tests.Orders.OrderTests.B\n  App.Tests.Billing.BillTests.C\n  App.Tests.Billing.BillTests.D\nDiscovered 4 tests.\n`;
  const covers = { 'App.Tests.Orders': [['back/src/Lib/Orders.cs', [[1, 30]]], ['back/tests/App.Tests/Orders/OrderTests.cs', [[1, 5]]]], 'App.Tests.Billing': [['back/src/Lib/Billing.cs', [[1, 30]]], ['back/tests/App.Tests/Billing/BillTests.cs', [[1, 5]]]] };
  const run = (command) => {
    if (command.includes('--list-tests')) return { status: 0, stdout: listed };
    const out = /-o "([^"]+)"/.exec(command)[1];
    const ns = /--filter-namespace (\S+)/.exec(command)[1].replace(/"$/, '');
    fs.writeFileSync(out, cobertura(root, covers[ns].map(([f, [[a, b]]]) => [f, Array.from({ length: b - a + 1 }, (_, i) => [a + i, 1])])));
    return { status: 0, stdout: '' };
  };
  const def = { root: 'back', strategy: 'dotnet', full: 'FULL', command: 'dotnet test --project {project}', testmap: { projects: ['App.Tests'] } };
  if (built) {
    const map = buildMap(root, 'back', def, [{ name: 'App.Tests', path: 'tests/App.Tests' }], { run });
    map.dirty = dirty;
    if (builtAt) map.built_at = builtAt;
    writeMap(root, 'back', map);
  }
  const testing = { mode: 'tdd', command: 'FULL ALL', checks: [], affected: [def] };
  return { root, base, put, git, testing, plan: () => affectedPlan(root, base, testing) };
}
const cmds = (p) => p.workspaces[0].commands;

test('map: built from groups that partition the project, with the lines each one ran', () => {
  const r = repo();
  const { map } = loadMap(r.root, 'back');
  assert.equal(map.complete, true);
  assert.deepEqual(map.projects['App.Tests'].groups.map((g) => g.id).sort(), ['App.Tests.Billing', 'App.Tests.Orders']);
  assert.deepEqual(map.projects['App.Tests'].groups.find((g) => g.id === 'App.Tests.Orders').files['back/src/Lib/Orders.cs'], [[1, 30]]);
});

test('map: groups that do not add up to the discovered tests are refused, not mapped', () => {
  const r = repo({ built: false });
  const def = r.testing.affected[0];
  assert.throws(() => buildMap(r.root, 'back', def, [{ name: 'App.Tests', path: 'tests/App.Tests' }], { run: () => ({ status: 0, stdout: 'Discovered 9 tests.\n  App.Tests.A.B.C.X\n' }) }), /not a partition/);
});

test('plan: a changed line selects only the groups that ran it', () => {
  const r = repo();
  fs.writeFileSync(path.join(r.root, 'back/src/Lib/Orders.cs'), lines(40).replace('// line 10', '// edited'));
  const p = r.plan();
  assert.deepEqual(cmds(p), ['cd back && dotnet test --project tests/App.Tests --filter-namespace App.Tests.Orders']);
  assert.deepEqual(p.workspaces[0].projects[0].partial.skipped, ['App.Tests.Billing']);
  assert.deepEqual(p.skipped, ['back: App.Tests (namespace App.Tests.Billing)']);
});

test('plan: a line no group ran falls back to the groups that ran the file; a file no group ran selects nothing', () => {
  const r = repo();
  fs.writeFileSync(path.join(r.root, 'back/src/Lib/Orders.cs'), lines(40).replace('// line 35', '// edited'));
  assert.deepEqual(cmds(r.plan()), ['cd back && dotnet test --project tests/App.Tests --filter-namespace App.Tests.Orders']);
  const q = repo();
  fs.writeFileSync(path.join(q.root, 'back/src/Lib/Unused.cs'), lines(10).replace('// line 2', '// edited'));
  const p = q.plan();
  assert.equal(p.scope, 'none', JSON.stringify(p));
  assert.deepEqual(p.workspaces[0].commands, []);
});

test('plan: two changes select the union of their groups, and a change both ran selects both', () => {
  const r = repo();
  fs.writeFileSync(path.join(r.root, 'back/src/Lib/Orders.cs'), lines(40).replace('// line 3', '// x'));
  fs.writeFileSync(path.join(r.root, 'back/src/Lib/Billing.cs'), lines(40).replace('// line 4', '// y'));
  assert.match(cmds(r.plan())[0], /--filter-namespace App\.Tests\.Billing --filter-namespace App\.Tests\.Orders$/);
});

test('plan: whatever the map cannot place keeps the whole project', () => {
  for (const [label, edit, expect] of [
    ['a new production file', (r) => r.put('back/src/Lib/Fresh.cs', 'class F {}\n'), /new since the test map/],
    ['a non-C# file', (r) => r.put('back/src/Lib/Lib.csproj', csproj() + '\n'), /not C#/],
  ]) {
    const r = repo();
    edit(r);
    const p = r.plan();
    assert.equal(cmds(p)[0], 'cd back && dotnet test --project tests/App.Tests', label);
    assert.match(p.workspaces[0].notes.join('|'), expect, label);
  }
  const d = repo({ dirty: ['back/src/Lib/Orders.cs'] });
  fs.writeFileSync(path.join(d.root, 'back/src/Lib/Orders.cs'), lines(40).replace('// line 3', '// x'));
  assert.equal(cmds(d.plan())[0], 'cd back && dotnet test --project tests/App.Tests');
});

test('plan: a new test file runs its own namespace even though no map knows it', () => {
  const r = repo();
  r.put('back/tests/App.Tests/Refunds/RefundTests.cs', 'namespace App.Tests.Refunds;\npublic class RefundTests {}\n');
  const p = r.plan();
  assert.deepEqual(cmds(p), ['cd back && dotnet test --project tests/App.Tests --filter-namespace App.Tests.Refunds']);
});

test('plan: without a usable map the plan stays at the project, and says why', () => {
  const none = repo({ built: false });
  none.put('back/src/Lib/Orders.cs', lines(40).replace('// line 3', '// x'));
  const p = none.plan();
  assert.equal(cmds(p)[0], 'cd back && dotnet test --project tests/App.Tests');
  assert.match(p.workspaces[0].notes.join('|'), /no test map/);
  const old = repo({ builtAt: '2020-01-01T00:00:00Z' });
  old.put('back/src/Lib/Orders.cs', lines(40).replace('// line 3', '// x'));
  assert.match(old.plan().workspaces[0].notes.join('|'), /days old/);
});

test('plan: a risk rule keeps a mapped project whole', () => {
  const r = repo();
  r.testing.risk = [{ paths: ['back/src/Lib/Orders.cs'], include: ['App.Tests'] }];
  fs.writeFileSync(path.join(r.root, 'back/src/Lib/Orders.cs'), lines(40).replace('// line 3', '// x'));
  assert.equal(cmds(r.plan())[0], 'cd back && dotnet test --project tests/App.Tests');
});

test('cli: testmap status says why a map cannot be used; build refuses a project without the configuration', () => {
  const r = repo({ built: false });
  const engine = path.join(lib, '..', 'medra.mjs');
  fs.mkdirSync(path.join(r.root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(r.root, 'docs', 'config-flow.yaml'), 'version: 1\nlanguage: en\ntesting:\n  mode: tdd\n  command: x\n  affected:\n    - root: back\n      strategy: dotnet\n      full: FULL\n      testmap:\n        projects: [App.Tests]\n');
  const sh = (...a) => { const p = execFileSync(process.execPath, [engine, ...a, '--json'], { cwd: r.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return JSON.parse(p); };
  const status = sh('testmap', 'status');
  assert.equal(status.maps[0].usable, false);
  assert.match(status.maps[0].reason, /no test map/);
  fs.writeFileSync(path.join(r.root, 'docs', 'config-flow.yaml'), 'version: 1\nlanguage: en\ntesting:\n  mode: tdd\n  command: x\n');
  assert.throws(() => sh('testmap', 'build'));
});
