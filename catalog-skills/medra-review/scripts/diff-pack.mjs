#!/usr/bin/env node
// Deterministic diff inventory for medra-review. Zero external dependencies (Node >= 20).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = '0.4.0';

class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseArgs(argv) {
  const opts = { base: null, staged: false, maxFiles: 40, json: false, version: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--staged') opts.staged = true;
    else if (a === '--version' || a === '-v' || a === '-V') opts.version = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--base' || a.startsWith('--base=')) {
      const val = a.includes('=') ? a.slice(7) : argv[++i];
      if (!val) throw new CliError(2, '--base needs a git ref');
      opts.base = val;
    } else if (a === '--max-files' || a.startsWith('--max-files=')) {
      const val = a.includes('=') ? a.slice(12) : argv[++i];
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1) throw new CliError(2, '--max-files must be a positive integer');
      opts.maxFiles = n;
    } else {
      throw new CliError(2, `unknown option: ${a}`);
    }
  }
  if (opts.staged && opts.base) throw new CliError(2, 'pass either --staged or --base, not both');
  return opts;
}

function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
}

function gitOk(cwd, args) {
  const r = git(cwd, args);
  return r.status === 0 ? r.stdout.trim() : null;
}

function classify(file) {
  const f = file.replace(/\\/g, '/');
  if (/(^|\/)tests?(\/|$)|\.test\.|_test\.|\.spec\./i.test(f)) return 'tests';
  if (/(^|\/)docs\/|\.(md|mdx|txt)$/i.test(f)) return 'docs';
  if (/(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig.*\.json|Dockerfile.*|\.github\/|.*\.(ya?ml|toml|ini|conf))$/i.test(f)) return 'config';
  return 'code';
}

function countLines(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.includes(0)) return 0;
    const text = buf.toString('utf8');
    if (!text) return 0;
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  } catch {
    return 0;
  }
}

export function buildDiffPack(cwd, opts = {}) {
  const root = gitOk(cwd, ['rev-parse', '--show-toplevel']);
  if (!root) throw new CliError(4, 'Not a git repository');
  const branch = gitOk(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  const hasHead = git(root, ['rev-parse', '--verify', 'HEAD']).status === 0;
  const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

  let mode = 'working-tree';
  let base = hasHead ? 'HEAD' : EMPTY_TREE;

  if (opts.staged) {
    mode = 'staged';
  } else if (opts.base) {
    if (git(root, ['rev-parse', '--verify', opts.base]).status !== 0) {
      throw new CliError(4, `Unknown git ref: ${opts.base}`);
    }
    mode = 'base';
    base = opts.base;
  } else {
    const dirty = (gitOk(root, ['status', '--porcelain']) ?? '').length > 0;
    if (!dirty && hasHead) {
      for (const cand of ['origin/main', 'origin/master', 'main', 'master']) {
        const mb = gitOk(root, ['merge-base', 'HEAD', cand]);
        const headSha = gitOk(root, ['rev-parse', 'HEAD']);
        if (mb && mb !== headSha) {
          mode = 'branch';
          base = mb;
          break;
        }
      }
      if (mode === 'working-tree' && git(root, ['rev-parse', '--verify', 'HEAD~1']).status === 0) {
        mode = 'last-commit';
        base = gitOk(root, ['rev-parse', 'HEAD~1']);
      }
    }
  }

  const diffArgs = mode === 'staged'
    ? ['diff', '--cached', '--numstat', ...(hasHead ? ['HEAD'] : [EMPTY_TREE])]
    : ['diff', '--numstat', base];
  const diffRes = git(root, diffArgs);
  if (diffRes.status !== 0) throw new CliError(4, diffRes.stderr.trim() || 'git diff failed');

  const entries = new Map();
  for (const line of diffRes.stdout.split('\n')) {
    if (!line.trim()) continue;
    const [a, d, ...rest] = line.split('\t');
    const file = rest.join('\t');
    if (!file) continue;
    const additions = a === '-' ? 0 : Number(a) || 0;
    const deletions = d === '-' ? 0 : Number(d) || 0;
    entries.set(file, {
      file,
      category: classify(file),
      status: mode === 'staged' ? 'staged' : 'modified',
      additions,
      deletions,
      binary: a === '-' && d === '-',
    });
  }

  if (mode !== 'staged') {
    const untracked = gitOk(root, ['ls-files', '--others', '--exclude-standard']) ?? '';
    for (const file of untracked.split('\n').filter(Boolean)) {
      if (entries.has(file)) continue;
      entries.set(file, {
        file,
        category: classify(file),
        status: 'untracked',
        additions: countLines(path.join(root, file)),
        deletions: 0,
        binary: false,
      });
    }
  }

  const allFiles = [...entries.values()].sort((a, b) => a.file.localeCompare(b.file));
  const by_category = { code: 0, tests: 0, config: 0, docs: 0 };
  let additions = 0;
  let deletions = 0;
  for (const f of allFiles) {
    by_category[f.category] = (by_category[f.category] ?? 0) + 1;
    additions += f.additions;
    deletions += f.deletions;
  }

  const maxFiles = opts.maxFiles ?? 40;
  const truncated = allFiles.length > maxFiles;
  const warnings = [];
  if (truncated) warnings.push(`Diff touches ${allFiles.length} files (limit ${maxFiles}); inspect critical code/tests first or pass --base.`);
  if (by_category.code > 0 && by_category.tests === 0) warnings.push('Code files changed with no test file changes in this diff.');

  return {
    ok: true,
    root,
    branch,
    mode,
    base,
    staged: mode === 'staged',
    totals: { files: allFiles.length, additions, deletions, by_category },
    truncated,
    warnings,
    files: truncated ? allFiles.slice(0, maxFiles) : allFiles,
  };
}

const USAGE = `diff-pack.mjs [--base <ref> | --staged] [--max-files <n>] [--json] [--version]`;

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  const jsonMode = process.argv.includes('--json');
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.version) {
      process.stdout.write(jsonMode ? `${JSON.stringify({ ok: true, version: VERSION })}\n` : `${VERSION}\n`);
      process.exit(0);
    }
    if (opts.help) {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    }
    const pack = buildDiffPack(process.cwd(), opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(pack)}\n`);
    } else {
      process.stdout.write(`branch: ${pack.branch} · mode: ${pack.mode} · base: ${pack.base}\n`);
      process.stdout.write(`files: ${pack.totals.files} (+${pack.totals.additions} -${pack.totals.deletions})\n`);
      for (const f of pack.files) process.stdout.write(`  [${f.category}] ${f.file} (+${f.additions} -${f.deletions})\n`);
      for (const w of pack.warnings) process.stdout.write(`warning: ${w}\n`);
    }
  } catch (err) {
    const code = err instanceof CliError ? err.code : 4;
    if (jsonMode) process.stdout.write(`${JSON.stringify({ ok: false, code, error: err.message })}\n`);
    else process.stderr.write(`diff-pack: ${err.message}\n`);
    process.exit(code);
  }
}
