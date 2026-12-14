// Git access for skill sources: resolve a ref to a commit, fetch exactly that commit into a private bare cache,
// list its tree and read blobs. Never checks out, never runs hooks, never fetches submodules or LFS content.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CliError, EXIT, sha256 } from '../util.js';

const SAFE_CONFIG = [
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'protocol.ext.allow=never',
  '-c', 'submodule.recurse=false',
  '-c', 'fetch.recurseSubmodules=false',
  '-c', 'core.symlinks=false',
];

function gitEnv() {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_ASKPASS: '', SSH_ASKPASS: '' };
}

export function git(args, { cwd, encoding = 'utf8', input } = {}) {
  try {
    return execFileSync('git', [...SAFE_CONFIG, ...args], {
      cwd, encoding, input, env: gitEnv(), maxBuffer: 256 << 20, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    if (e.code === 'ENOENT') throw new CliError(EXIT.ENV, 'git not found on PATH (required for git sources)');
    const msg = String(e.stderr || e.message).trim().split('\n').slice(-2).join(' ');
    throw new CliError(EXIT.ENV, `git ${args[0]} failed: ${msg}`);
  }
}

/** A source URL or path must never be parsed by git as an option. */
export function assertSafeUrl(url) {
  if (typeof url !== 'string' || !url || url.startsWith('-') || /[\0\n]/.test(url)) {
    throw new CliError(EXIT.USAGE, `invalid source location: ${JSON.stringify(url)}`);
  }
  if (/^ext::/i.test(url)) throw new CliError(EXIT.USAGE, 'ext:: transports are not allowed');
  return url;
}

export const isCommit = (s) => /^[0-9a-f]{40}$/.test(String(s));

/** Resolve a branch, tag or `HEAD` on a remote to a commit SHA (tags are peeled). */
export function resolveRef(url, ref = 'HEAD') {
  assertSafeUrl(url);
  if (isCommit(ref)) return ref;
  if (String(ref).startsWith('-')) throw new CliError(EXIT.USAGE, `invalid ref: ${ref}`);
  const out = git(['ls-remote', url, ref, `refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`]);
  const rows = out.trim().split('\n').filter(Boolean).map((l) => l.split('\t'));
  const pick = (name) => rows.find((r) => r[1] === name)?.[0];
  const sha = pick(`refs/tags/${ref}^{}`) || pick(`refs/tags/${ref}`) || pick(`refs/heads/${ref}`) || pick(ref) || rows[0]?.[0];
  if (!sha || !isCommit(sha)) throw new CliError(EXIT.REFUSED, `${url}: ref "${ref}" not found`);
  return sha;
}

/** Bare cache repo for a source URL under <home>/cache/git/. */
export function cacheRepo(home, url) {
  const dir = path.join(home, 'cache', 'git', sha256(url).slice(0, 24));
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true });
    git(['init', '-q', '--bare', dir]);
  }
  return dir;
}

function hasCommit(repo, commit) {
  try {
    git(['cat-file', '-e', `${commit}^{commit}`], { cwd: repo });
    return true;
  } catch {
    return false;
  }
}

/** Fetch exactly `commit` (shallow) from `url` into the cache; `ref` is a fallback for servers that refuse SHA wants. */
export function fetchCommit(home, url, commit, ref) {
  assertSafeUrl(url);
  const repo = cacheRepo(home, url);
  if (hasCommit(repo, commit)) return repo;
  try {
    git(['fetch', '-q', '--depth', '1', '--no-tags', url, commit], { cwd: repo });
  } catch (e) {
    if (!ref) throw e;
    git(['fetch', '-q', '--depth', '1', '--no-tags', url, ref], { cwd: repo });
  }
  if (!hasCommit(repo, commit)) throw new CliError(EXIT.REFUSED, `${url}: commit ${commit} is not reachable (ref moved?)`);
  return repo;
}

/**
 * Tree entries of `commit`, optionally under `prefix`: [{ mode, type, oid, path }].
 * mode 120000 = symlink, 100755 = executable, 160000 = submodule (type "commit").
 */
export function listTree(repo, commit, prefix) {
  const args = ['ls-tree', '-r', '-z', '--full-tree', commit];
  if (prefix) args.push('--', prefix);
  const out = git(args, { cwd: repo });
  return out.split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, type, oid] = line.slice(0, tab).split(' ');
    return { mode, type, oid, path: line.slice(tab + 1) };
  });
}

export function readBlob(repo, oid) {
  return git(['cat-file', 'blob', oid], { cwd: repo, encoding: 'buffer' });
}
