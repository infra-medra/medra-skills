#!/usr/bin/env node
// Builds catalog-skills/medra-security/references/attack-index.json from the official MITRE ATT&CK Enterprise pages:
// tactics, techniques and sub-techniques with their ids, names and tactic membership. No descriptions are copied.
// ATT&CK is used under MITRE's terms (https://attack.mitre.org/resources/legal-and-branding/terms-of-use/): the notice
// below travels with the data. Usage: node scripts/build-attack-index.mjs   (needs network; Node >= 20)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://attack.mitre.org';
const get = async (p) => { const r = await fetch(BASE + p, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); };
const clean = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();

const tacticsHtml = await get('/tactics/enterprise/');
const tactics = [...new Set([...tacticsHtml.matchAll(/<a href="\/tactics\/(TA\d{4})"[^>]*>\s*([^<]*?)\s*<\/a>/g)].map((m) => `${m[1]}|${clean(m[2])}`))]
  .map((x) => x.split('|')).filter(([, n]) => n && !/^TA\d{4}$/.test(n)).map(([id, name]) => ({ id, name }));

const rows = (await get('/techniques/enterprise/')).split(/<tr class="(?:sub )?technique">/).slice(1);
const items = new Map();
for (const row of rows) {
  const links = [...row.matchAll(/<a href="\/techniques\/(T\d{4}(?:\/\d{3})?)"[^>]*>\s*([^<]*?)\s*<\/a>/g)];
  if (links.length < 2) continue;
  const id = links[0][1].replace('/', '.');
  const name = clean(links[1][2]);
  items.set(id, { id, name, tactics: [] });
}
for (const t of tactics) {
  const html = await get(`/tactics/${t.id}/`);
  // Only the id cell of each table row: descriptions link to other techniques and must not count.
  for (const row of html.split(/<tr class="(?:sub )?technique">/).slice(1)) {
    const m = /<a href="\/techniques\/(T\d{4}(?:\/\d{3})?)"/.exec(row);
    const it = m && items.get(m[1].replace('/', '.'));
    if (it && !it.tactics.includes(t.id)) it.tactics.push(t.id);
  }
}
const version = (tacticsHtml.match(/ATT&amp;CK v(\d+(?:\.\d+)?)/) ?? tacticsHtml.match(/\bv(\d{2}(?:\.\d+)?)\b/))?.[1] ?? 'unknown';
const list = [...items.values()];
if (tactics.length < 12 || list.length < 150 || list.some((i) => !i.name)) throw new Error(`unexpected counts: ${tactics.length} tactics, ${list.length} techniques`);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-security', 'references', 'attack-index.json');
fs.writeFileSync(out, JSON.stringify({
  notice: '© The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation. MITRE ATT&CK® is used under https://attack.mitre.org/resources/legal-and-branding/terms-of-use/ (royalty-free license to use ATT&CK for research, development and commercial purposes, provided this notice and the license are reproduced).',
  domain: 'enterprise',
  version,
  fetched: new Date().toISOString().slice(0, 10),
  source: `${BASE}/`,
  tactics,
  techniques: list.map((i) => [i.id, i.name, i.tactics]),
}) + '\n');
console.log(`wrote ${path.relative(process.cwd(), out)}: ${tactics.length} tactics, ${list.filter((i) => !i.id.includes('.')).length} techniques, ${list.filter((i) => i.id.includes('.')).length} sub-techniques, version ${version}`);
