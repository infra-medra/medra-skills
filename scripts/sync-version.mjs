#!/usr/bin/env node
// Synchronizes package.json version into every skill under catalog-skills/ (SKILL.md and versioned scripts) and CHANGELOG.md.
// Runs automatically on `npm version` (staging updated files for the version commit) or checks with `--check`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const today = new Date().toISOString().slice(0, 10);

function discoverTargets() {
  const catalogDir = path.join(root, 'catalog-skills');
  const out = [];
  if (!fs.existsSync(catalogDir)) return out;
  for (const skill of fs.readdirSync(catalogDir).sort()) {
    const skillDir = path.join(catalogDir, skill);
    if (!fs.statSync(skillDir).isDirectory()) continue;
    if (fs.existsSync(path.join(skillDir, 'SKILL.md'))) {
      out.push({
        rel: `catalog-skills/${skill}/SKILL.md`,
        pattern: /^version:\s*.*$/m,
        replace: `version: ${version}`,
        extract: (text) => text.match(/^version:\s*(.+)$/m)?.[1]?.trim() ?? null,
      });
    }
    const scriptsDir = path.join(skillDir, 'scripts');
    if (fs.existsSync(scriptsDir)) {
      for (const file of fs.readdirSync(scriptsDir).sort()) {
        if (!file.endsWith('.mjs')) continue;
        const text = fs.readFileSync(path.join(scriptsDir, file), 'utf8');
        if (/^const VERSION = '[^']*';$/m.test(text)) {
          out.push({
            rel: `catalog-skills/${skill}/scripts/${file}`,
            pattern: /^const VERSION = '[^']*';$/m,
            replace: `const VERSION = '${version}';`,
            extract: (t) => t.match(/^const VERSION = '([^']*)';$/m)?.[1] ?? null,
          });
        }
      }
    }
  }
  return out;
}

const targets = discoverTargets();

if (checkOnly) {
  const mismatches = [];
  for (const t of targets) {
    const text = fs.readFileSync(path.join(root, t.rel), 'utf8');
    const found = t.extract(text);
    if (found !== version) mismatches.push(`${t.rel}: found ${found ?? 'missing'}, expected ${version}`);
  }
  if (mismatches.length) {
    console.error(`Version mismatch against package.json (${version}):\n- ${mismatches.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Versions in sync: ${version}`);
  process.exit(0);
}

const changed = [];
for (const t of targets) {
  const file = path.join(root, t.rel);
  const text = fs.readFileSync(file, 'utf8');
  if (!t.pattern.test(text)) throw new Error(`Could not find version pattern in ${t.rel}`);
  const next = text.replace(t.pattern, t.replace);
  if (next !== text) {
    fs.writeFileSync(file, next);
    changed.push(t.rel);
  }
}

const changelogPath = path.join(root, 'CHANGELOG.md');
if (fs.existsSync(changelogPath)) {
  const cl = fs.readFileSync(changelogPath, 'utf8');
  let nextCl = cl;
  const unreleasedRe = new RegExp(`^## ${version.replaceAll('.', '\\.')} — unreleased$`, 'm');
  const anyVersionRe = new RegExp(`^## ${version.replaceAll('.', '\\.')}\\b`, 'm');
  if (unreleasedRe.test(cl)) {
    nextCl = cl.replace(unreleasedRe, `## ${version} — ${today}`);
  } else if (!anyVersionRe.test(cl)) {
    nextCl = cl.replace(/^# Changelog\n+/, `# Changelog\n\n## ${version} — ${today}\n\n- Release ${version}.\n\n`);
  }
  if (nextCl !== cl) {
    fs.writeFileSync(changelogPath, nextCl);
    changed.push('CHANGELOG.md');
  }
}

if (changed.length && fs.existsSync(path.join(root, '.git'))) {
  execFileSync('git', ['add', ...changed], { cwd: root, stdio: 'inherit' });
}

console.log(`Synced version ${version}${changed.length ? ` (updated: ${changed.join(', ')})` : ' (already in sync)'}`);
