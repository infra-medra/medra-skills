import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'catalog-skills', 'medra-security', 'scripts', 'ref.mjs');
const indexFile = path.join(root, 'catalog-skills', 'medra-security', 'references', 'asvs-index.json');
const { ALIASES, lookup } = await import(script);
const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('asvs index: pinned version, ids and titles only', () => {
  assert.equal(index.version, '5.0.0');
  assert.match(index.csv_sha256, /^[0-9a-f]{64}$/);
  assert.equal(index.requirements, index.chapters.reduce((n, c) => n + c.sections.reduce((m, s) => m + s.reqs.length, 0), 0));
  for (const c of index.chapters) {
    assert.match(c.id, /^V\d+$/);
    for (const s of c.sections) {
      assert.ok(s.id.startsWith(`${c.id}.`), `${s.id} sits under ${c.id}`);
      assert.ok(s.name.length < 80, 'a section title, not prose');
      for (const [id, level] of s.reqs) {
        assert.ok(id.startsWith(`${s.id}.`), `${id} sits under ${s.id}`);
        assert.ok([1, 2, 3].includes(level));
      }
    }
  }
  assert.ok(!/Verify that/.test(fs.readFileSync(indexFile, 'utf8')), 'the requirement wording is not copied');
});

test('asvs aliases: every target exists and holds requirements', () => {
  const known = (t) => index.chapters.some((c) => c.id === t || c.sections.some((s) => s.id === t));
  for (const [word, targets] of Object.entries(ALIASES)) for (const t of targets) assert.ok(known(t), `${word} → ${t} is not in the index`);
});

test('ref asvs: topics, ids and levels', () => {
  const jwt = lookup(index, ['jwt']);
  assert.deepEqual(jwt.map((h) => h.section), ['V9.1', 'V9.2']);
  assert.ok(lookup(index, ['oauth', 'redirect']).every((h) => h.section.startsWith('V10')));
  assert.deepEqual(lookup(index, ['V7.2'])[0].requirements.map(([r]) => r), ['V7.2.1', 'V7.2.2', 'V7.2.3', 'V7.2.4']);
  assert.deepEqual(lookup(index, ['V6.2.1']).map((h) => h.requirements.map(([r]) => r)), [['V6.2.1']]);
  assert.ok(lookup(index, ['V10.4'], 1).every((h) => h.requirements.every(([, l]) => l === 1)));
  assert.deepEqual(lookup(index, ['zzz']), []);
});

test('ref asvs: cli lists chapters, answers --json, loosens only when nothing matches every word', () => {
  const list = run('asvs');
  assert.equal(list.status, 0);
  assert.match(list.stdout, /OWASP ASVS 5\.0\.0 \(\d+ requirements\)/);
  assert.match(list.stdout, /V7 +Session Management/);
  const json = JSON.parse(run('asvs', 'session', '--json').stdout);
  assert.equal(json.standard, 'OWASP ASVS 5.0.0');
  assert.ok(json.matches.some((m) => m.section === 'V7.4'));
  assert.match(run('asvs', 'session', 'cookie').stdout, /none matched every word/);
  assert.match(run('asvs', 'jwt').stdout, /read the wording at https:\/\/github\.com\/OWASP\/ASVS\//);
  assert.equal(run('asvs', 'jwt', '--level', '9').status, 2);
  assert.equal(run('nope', 'x').status, 2);
  assert.match(run('--version').stdout, /^\d+\.\d+\.\d+$/m);
});

const owasp = JSON.parse(fs.readFileSync(path.join(root, 'catalog-skills', 'medra-security', 'references', 'owasp-index.json'), 'utf8'));
const { LIST_ALIASES, listLookup } = await import(script);

test('owasp index: ten Top 10:2025 risks, ten API 2023 risks, the cheat sheets, ids and links only', () => {
  assert.deepEqual(owasp.top10.items.map((i) => i.id), ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10']);
  assert.deepEqual(owasp.api.items.map((i) => i.id), ['API1', 'API2', 'API3', 'API4', 'API5', 'API6', 'API7', 'API8', 'API9', 'API10']);
  assert.equal(owasp.top10.items.find((i) => i.id === 'A05').name, 'Injection');
  assert.ok(owasp.cheatsheets.items.length >= 100);
  for (const i of [...owasp.top10.items, ...owasp.api.items, ...owasp.cheatsheets.items]) {
    assert.match(i.url, /^https:\/\/(top10\.owasp\.org|owasp\.org|cheatsheetseries\.owasp\.org)\//);
    assert.ok(i.name.length < 80);
  }
});

test('owasp aliases: every target exists', () => {
  for (const [std, map] of Object.entries(LIST_ALIASES)) {
    const ids = new Set((owasp[std === 'cheatsheet' ? 'cheatsheets' : std]).items.map((i) => i.id));
    for (const [word, targets] of Object.entries(map)) for (const t of targets) assert.ok(ids.has(t), `${std}: ${word} → ${t} is not in the index`);
  }
});

test('ref top10, api, cheatsheet, find: topics, ids and one call over everything', () => {
  const items = (std) => owasp[std === 'cheatsheet' ? 'cheatsheets' : std].items;
  assert.deepEqual(listLookup(items('top10'), LIST_ALIASES.top10, ['injection']).map((i) => i.id), ['A05']);
  assert.deepEqual(listLookup(items('top10'), LIST_ALIASES.top10, ['ssrf']).map((i) => i.id), ['A01']);
  assert.deepEqual(listLookup(items('top10'), LIST_ALIASES.top10, ['A07']).map((i) => i.id), ['A07']);
  assert.deepEqual(listLookup(items('api'), LIST_ALIASES.api, ['bola']).map((i) => i.id), ['API1']);
  assert.ok(listLookup(items('cheatsheet'), LIST_ALIASES.cheatsheet, ['sqli']).some((i) => i.id === 'SQL_Injection_Prevention'));
  assert.match(run('top10').stdout, /A10 +Mishandling of Exceptional Conditions/);
  assert.match(run('api', 'rate', 'limit').stdout, /API4/);
  assert.match(run('cheatsheet', 'jwt').stdout, /JSON_Web_Token_Cheat_Sheet\.html/);
  assert.match(run('cheatsheets', 'jwt').stdout, /JSON Web Token/);
  const all = JSON.parse(run('find', 'jwt', '--json').stdout);
  assert.ok(all.asvs.matches.length && all.top10.matches.length && all.api.matches.length && all.cheatsheet.matches.length);
  assert.equal(run('find').status, 2);
});

const attack = JSON.parse(fs.readFileSync(path.join(root, 'catalog-skills', 'medra-security', 'references', 'attack-index.json'), 'utf8'));
const frameworks = JSON.parse(fs.readFileSync(path.join(root, 'catalog-skills', 'medra-security', 'references', 'frameworks.json'), 'utf8'));

test('attack index: tactics, techniques and sub-techniques, ids and names only, with MITRE\'s notice', () => {
  assert.match(attack.notice, /The MITRE Corporation/);
  assert.match(attack.notice, /terms-of-use/);
  const tactics = new Set(attack.tactics.map((t) => t.id));
  assert.ok(tactics.size >= 12);
  assert.ok(attack.techniques.length > 600);
  for (const [id, name, tacs] of attack.techniques) {
    assert.match(id, /^T\d{4}(\.\d{3})?$/);
    assert.ok(name.length > 0 && name.length < 90, 'a name, not a description');
    assert.ok(tacs.length > 0 && tacs.every((t) => tactics.has(t)), `${id} sits in known tactics`);
  }
});

test('stride and sdl: every cross-reference points at something that exists', () => {
  const asvsKnown = (t) => index.chapters.some((c) => c.id === t || c.sections.some((s) => s.id === t));
  const ids = (std) => new Set(owasp[std].items.map((i) => i.id));
  assert.deepEqual(frameworks.stride.items.map((i) => i.id), ['S', 'T', 'R', 'I', 'D', 'E']);
  for (const i of frameworks.stride.items) {
    for (const t of i.asvs) assert.ok(asvsKnown(t), `${i.id}: ASVS ${t}`);
    for (const t of i.top10) assert.ok(ids('top10').has(t), `${i.id}: ${t}`);
    for (const t of i.api) assert.ok(ids('api').has(t), `${i.id}: ${t}`);
    for (const t of i.cheatsheets) assert.ok(ids('cheatsheets').has(t), `${i.id}: ${t}`);
  }
  assert.deepEqual(frameworks.sdl.items.map((i) => i.id), ['training', 'requirements', 'design', 'implementation', 'verification', 'release', 'response']);
});

test('ref stride, sdl, attack: cli', () => {
  assert.match(run('stride').stdout, /E {2}Elevation of Privilege/);
  const s = run('stride', 'S').stdout;
  assert.match(s, /Spoofing/);
  assert.ok(!/Tampering/.test(s), 'a category id answers with that category only');
  assert.match(run('stride', 'tampering').stdout, /ASVS 5\.0\.0: V1/);
  assert.match(run('sdl', 'design').stdout, /threat-model mode/);
  const list = run('attack').stdout;
  assert.match(list, /TA0006 {2}Credential Access/);
  assert.match(list, /The MITRE Corporation/);
  const t = run('attack', 'T1110').stdout;
  assert.match(t, /T1110 {2}Brute Force/);
  assert.match(t, /T1110\.003 {2}Password Spraying/);
  assert.match(run('attack', 'brute', 'force').stdout, /T1110/);
  assert.ok(JSON.parse(run('attack', 'TA0006', '--json').stdout).matches.length > 5);
  assert.match(run('attack', 'zzz').stdout, /no ATT&CK technique matches/);
  assert.match(run('attack', 'T1110').stdout, /The MITRE Corporation/);
});

// What an auditor looks up for a vulnerable app: each topic must reach the standards that cover it.
const AUDIT_TOPICS = [
  ['sql', ['V1.2', 'A05', 'SQL_Injection_Prevention']],
  ['jwt', ['V9.1', 'API2', 'JSON_Web_Token']],
  ['cors', ['V3.5', 'API8', 'CORS_Security']],
  ['idor', ['V8.2', 'A01', 'Insecure_Direct_Object_Reference_Prevention']],
  ['ssrf', ['V1.3', 'A01', 'API7', 'Server_Side_Request_Forgery_Prevention']],
  ['mass assignment', ['V15.3', 'API3', 'Mass_Assignment']],
  ['error', ['V16.5', 'A10', 'Error_Handling']],
  ['secrets', ['V13.3', 'Secrets_Management']],
  ['rate limit', ['V2.4', 'API4', 'Denial_of_Service']],
];

test('find: the topics of a vulnerable app reach the standards that cover them', () => {
  for (const [topic, expected] of AUDIT_TOPICS) {
    const r = JSON.parse(run('find', ...topic.split(' '), '--json').stdout);
    const got = new Set([...r.asvs.matches.map((m) => m.section), ...r.top10.matches.map((m) => m.id), ...r.api.matches.map((m) => m.id), ...r.cheatsheet.matches.map((m) => m.id)]);
    for (const id of expected) assert.ok(got.has(id), `"${topic}" should reach ${id}; got ${[...got].join(', ')}`);
  }
});

test('asvs: a word matches a title word or its start, never the middle of one', () => {
  assert.ok(!lookup(index, ['rate']).some((h) => h.section === 'V7.6'), '"rate" is not in "federated"');
  assert.ok(lookup(index, ['inject']).some((h) => h.section === 'V1.2'), '"inject" starts "injection"');
});

test('asvs: a level that hides every match says so instead of reporting nothing', () => {
  const out = run('asvs', 'secrets', '--level', '1').stdout;
  assert.match(out, /at level ≤ 1, but it does at a higher level/);
  assert.match(run('asvs', 'zzz', '--level', '1').stdout, /list the chapters/);
});

test('lookup fallback: each result says which word matched, so a stray word is easy to drop', () => {
  const hits = lookup(index, ['token', 'storage'], 3, true);
  assert.deepEqual(hits.find((h) => h.section === 'V5.3').matched, ['storage']);
  assert.deepEqual(hits.find((h) => h.section === 'V9.1').matched, ['token']);
  assert.match(run('asvs', 'token', 'storage').stdout, /\(matched: token\)/);
  assert.ok(!lookup(index, ['token', 'storage']).length, 'the strict match still needs every word');
});
