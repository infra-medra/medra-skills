// Project lockfile (.medra-skills/skills.lock.json, meant to be committed) and global registry
// (~/.medra-skills/global.lock.json). One entry per installed skill name. Never holds tokens or secrets.
import path from 'node:path';
import { CliError, EXIT, globalHome, projectHome, readJson, writeJson } from '../util.js';

export const LOCK_VERSION = 1;

export function lockPath(scope, { projectRoot, env }) {
  return scope === 'global' ? path.join(globalHome(env), 'global.lock.json') : path.join(projectHome(projectRoot), 'skills.lock.json');
}

export function readLock(scope, ctx) {
  const file = lockPath(scope, ctx);
  const lock = readJson(file, { lockfile_version: LOCK_VERSION, skills: {} });
  if (lock.lockfile_version !== LOCK_VERSION) throw new CliError(EXIT.ENV, `${file}: unsupported lockfile_version ${lock.lockfile_version}`);
  lock.skills ??= {};
  return lock;
}

export function writeLock(scope, ctx, lock) {
  const sorted = Object.fromEntries(Object.keys(lock.skills).sort().map((k) => [k, lock.skills[k]]));
  writeJson(lockPath(scope, ctx), { lockfile_version: LOCK_VERSION, skills: sorted });
}

/** Directories are stored relative to the project in a project lock (portable across clones). */
export function storeDir(scope, dir, { projectRoot }) {
  return scope === 'global' ? dir : path.relative(projectRoot, dir).split(path.sep).join('/');
}

export function loadDir(scope, stored, { projectRoot }) {
  return scope === 'global' ? stored : path.join(projectRoot, ...stored.split('/'));
}
