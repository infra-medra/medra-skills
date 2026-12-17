#!/usr/bin/env node
// Builds catalog-skills/medra-security/references/owasp-index.json from the official OWASP pages:
// Top 10:2025, API Security Top 10:2023 and the Cheat Sheet Series sitemap. Keeps identifiers, titles and links only.
// Usage: node scripts/build-owasp-index.mjs   (needs network; Node >= 20)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOP10 = 'https://top10.owasp.org/2025/0x00_2025-Introduction/';
const API = 'https://owasp.org/API-Security/editions/2023/en/0x11-t10/';
const SITEMAP = 'https://cheatsheetseries.owasp.org/sitemap.xml';
const get = async (url) => { const r = await fetch(url, { redirect: 'follow' }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const abs = (href, base) => new URL(href, base).href;

/** Items of an edition page: the nav links whose path matches `rx`, read in page order without repeats. */
function listItems(html, base, rx, idOf) {
  const seen = new Map();
  for (const m of html.matchAll(/<a[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = abs(m[1], base);
    const hit = rx.exec(href);
    if (!hit || seen.has(hit[0])) continue;
    const label = text(m[2]);
    const id = idOf(hit, label);
    if (id) seen.set(hit[0], { id, name: label.replace(/^(A\d+|API\d+)(:\d{4})?\s*[-:]?\s*/, '').trim(), url: href });
  }
  return [...seen.values()];
}

const top10 = listItems(await get(TOP10), TOP10, /\/2025\/A(\d\d)_2025-[^/]+\//, (m) => `A${m[1]}`);
const api = listItems(await get(API), API, /\/2023\/en\/0xa([0-9a])-[^/]+\//, (m) => `API${parseInt(m[1], 16)}`);
const sitemap = await get(SITEMAP);
const sheets = [...sitemap.matchAll(/<loc>(https:\/\/cheatsheetseries\.owasp\.org\/cheatsheets\/([^<]+?)_Cheat_Sheet\.html)<\/loc>/g)]
  .map((m) => ({ id: m[2], name: m[2].replace(/_/g, ' '), url: m[1] }));

if (top10.length !== 10 || api.length !== 10 || sheets.length < 100) throw new Error(`unexpected counts: top10 ${top10.length}, api ${api.length}, cheatsheets ${sheets.length}`);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-security', 'references', 'owasp-index.json');
fs.writeFileSync(out, JSON.stringify({
  license: 'CC BY-SA 4.0 sources; identifiers, titles and links only, no body text',
  fetched: new Date().toISOString().slice(0, 10),
  top10: { edition: '2025', source: 'https://top10.owasp.org/2025/', items: top10 },
  api: { edition: '2023', source: 'https://owasp.org/API-Security/editions/2023/en/', items: api },
  cheatsheets: { source: 'https://cheatsheetseries.owasp.org/', items: sheets },
}) + '\n');
console.log(`wrote ${path.relative(process.cwd(), out)}: ${top10.length} Top 10, ${api.length} API, ${sheets.length} cheat sheets`);
