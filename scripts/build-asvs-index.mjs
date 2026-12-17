#!/usr/bin/env node
// Builds catalog-skills/medra-security/references/asvs-index.json from the official ASVS CSV.
// Keeps only identifiers, chapter/section titles and levels; the requirement wording is never copied.
// Usage: node scripts/build-asvs-index.mjs <path-to-OWASP_Application_Security_Verification_Standard_<version>_en.csv> <version>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [csvPath, version] = process.argv.slice(2);
if (!csvPath || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: build-asvs-index.mjs <csv> <version, e.g. 5.0.0>');
  process.exit(2);
}

/** Minimal RFC 4180 parser: quoted fields may hold commas, quotes ("") and newlines. */
export function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const raw = fs.readFileSync(csvPath);
const [header, ...rows] = parseCsv(raw.toString('utf8'));
const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
for (const need of ['chapter_id', 'chapter_name', 'section_id', 'section_name', 'req_id', 'L']) {
  if (!(need in col)) { console.error(`CSV has no ${need} column`); process.exit(1); }
}

const chapters = [];
for (const r of rows) {
  const [cid, cname, sid, sname, rid, lvl] = ['chapter_id', 'chapter_name', 'section_id', 'section_name', 'req_id', 'L'].map((k) => r[col[k]].trim());
  let ch = chapters.find((c) => c.id === cid);
  if (!ch) chapters.push(ch = { id: cid, name: cname, sections: [] });
  let sec = ch.sections.find((s) => s.id === sid);
  if (!sec) ch.sections.push(sec = { id: sid, name: sname, reqs: [] });
  sec.reqs.push([rid, Number(lvl)]);
}

const index = {
  standard: 'OWASP ASVS',
  version,
  license: 'CC BY-SA 4.0 (titles and identifiers only; requirement text is not included)',
  source: `https://github.com/OWASP/ASVS/tree/v${version}/${version.split('.').slice(0, 2).join('.')}/en`,
  csv_sha256: crypto.createHash('sha256').update(raw).digest('hex'),
  requirements: chapters.reduce((n, c) => n + c.sections.reduce((m, s) => m + s.reqs.length, 0), 0),
  chapters,
};
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog-skills', 'medra-security', 'references', 'asvs-index.json');
fs.writeFileSync(out, JSON.stringify(index) + '\n');
console.log(`wrote ${path.relative(process.cwd(), out)}: ${chapters.length} chapters, ${index.requirements} requirements`);
