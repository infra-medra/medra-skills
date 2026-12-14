// Fixtures for the technology-skills tests: throwaway git repos and projects, no network.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BIN = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'bin', 'medra-skills.js');

export function tmp(prefix = 'tech-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function skillMd(name, description = `Fixture skill ${name} for tests of the technology skills manager.`, extra = '') {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nDo the thing.\n`;
}

/** Write `files` ({ 'rel/path': string | { content, mode } }) under `dir`. */
export function writeTree(dir, files) {
  for (const [rel, spec] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (spec && typeof spec === 'object' && spec.symlink) fs.symlinkSync(spec.symlink, full);
    else {
      fs.writeFileSync(full, typeof spec === 'string' ? spec : spec.content);
      if (spec?.mode) fs.chmodSync(full, spec.mode);
    }
  }
}

const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

/** Create a git repo with `files`, commit, return { url, commit, commitFiles(files, msg) }. */
export function gitRepo(files) {
  const dir = tmp('tech-src-');
  g(dir, 'init', '-q', '-b', 'main');
  const commitFiles = (more, msg = 'update') => {
    writeTree(dir, more);
    g(dir, 'add', '-A');
    g(dir, 'commit', '-q', '-m', msg);
    return g(dir, 'rev-parse', 'HEAD');
  };
  const commit = commitFiles(files, 'init');
  return { url: dir, dir, commit, commitFiles, tag: (name) => g(dir, 'tag', name) };
}

/** Environment for CLI runs: isolated MEDRA_SKILLS_HOME and HOME. */
export function isolatedEnv(extra = {}) {
  const home = tmp('tech-home-');
  return { ...process.env, HOME: home, USERPROFILE: home, MEDRA_SKILLS_HOME: path.join(home, '.medra-skills'), ...extra };
}

export function runCli(args, { cwd, env } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}
