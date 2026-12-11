// Zero-dependency globbing for the ported engine: a picomatch-compatible matcher for the patterns
// medra uses (testing.paths, capability **Paths:**, learning scopes) and a file lister in place of
// fast-glob + ignore. Supports `**` (any number of segments), `*`, `?`, `[...]` and `{a,b}`; with
// `dot: false` a wildcard never matches a segment starting with ".", as in picomatch and fast-glob.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const esc = (c) => c.replace(/[.+^$()|\\/]/g, '\\$&');

function segmentRegex(seg, dot) {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') { re += '[^/]*'; while (seg[i + 1] === '*') i++; }
    else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = seg.indexOf(']', i + 2);
      if (end < 0) { re += '\\['; continue; }
      let cls = seg.slice(i + 1, end).replace(/\\/g, '\\\\');
      if (cls[0] === '!') cls = `^${cls.slice(1)}`;
      re += `[${cls}]`;
      i = end;
    } else if (c === '{') {
      const end = seg.indexOf('}', i);
      if (end < 0) { re += '\\{'; continue; }
      re += `(?:${seg.slice(i + 1, end).split(',').map((alt) => segmentRegex(alt, true)).join('|')})`;
      i = end;
    } else re += esc(c);
  }
  // Without dot, a segment that does not itself start with a literal "." never matches a dotfile.
  return !dot && seg[0] !== '.' ? `(?!\\.)${re}` : re;
}

export function globToRegExp(glob, { dot = false } = {}) {
  const segs = glob.replace(/^\.\//, '').split('/');
  const any = dot ? '[^/]*' : '(?!\\.)[^/]*';
  let re = '^';
  segs.forEach((seg, i) => {
    const last = i === segs.length - 1;
    const trailingGlobstarNext = i === segs.length - 2 && segs[i + 1] === '**';
    if (seg === '**') {
      // A trailing "/**" also matches the directory itself ("test/**" matches "test"), as in picomatch.
      if (last) re += i === 0 ? `(?:${any}(?:/${any})*)?` : `(?:/${any}(?:/${any})*)?`;
      else re += `(?:${any}/)*`;
    } else re += segmentRegex(seg, dot) + (last || trailingGlobstarNext ? '' : '/');
  });
  return new RegExp(`${re}$`);
}

/** picomatch(globs, { dot }) → (path) => boolean, true when any glob matches the POSIX-style path. */
export default function picomatch(globs, { dot = false } = {}) {
  const list = (Array.isArray(globs) ? globs : [globs]).filter(Boolean).map((g) => globToRegExp(g, { dot }));
  return (p) => list.some((re) => re.test(String(p).replace(/\\/g, '/').replace(/^\.\//, '')));
}

function walk(root, dir = '') {
  const abs = path.join(root, dir);
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => {
    const relPath = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return e.name === '.git' || e.name === 'node_modules' ? [] : walk(root, relPath);
    return e.isFile() ? [relPath] : [];
  });
}

/**
 * Files under `root` matching any of `patterns`, as sorted project-relative paths — fast-glob's
 * `onlyFiles` result. Uses git's view of the tree (tracked plus untracked, .gitignore applied) when
 * `root` is a git work tree, else a walk that skips .git/ and node_modules/. `exclude` lists
 * directory prefixes to leave out.
 */
export function globFiles(root, patterns, { dot = false, exclude = [] } = {}) {
  let files;
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 << 20 }).toString();
    files = out.split('\0').filter(Boolean);
  } catch {
    files = walk(root);
  }
  const isMatch = picomatch(patterns, { dot });
  const kept = files.filter((f) => !exclude.some((p) => f.startsWith(p)) && isMatch(f) && fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile());
  return [...new Set(kept)].sort();
}
