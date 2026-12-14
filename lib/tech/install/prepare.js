// Shared by scan, approve and the install engine: from a ref to { source, revision, name, files }.
import { parseFrontmatter } from '../../../bin/medra-skills.js';
import { readSkillFiles, resolveRevision } from '../registry/sources.js';
import { CliError, EXIT, isValidSkillName } from '../util.js';
import { loadConfig, saveConsent, createScanners } from '../security/validate.js';

export function prepareSkill(ref, { sources, env, revision }) {
  const source = sources.get(ref.source);
  if (!source) throw new CliError(EXIT.USAGE, `unknown source: ${ref.source}`);
  const rev = revision ?? resolveRevision(source, ref.ref);
  const files = readSkillFiles(source, rev, ref.path, { env });
  if (!files.length) throw new CliError(EXIT.REFUSED, `${source.id}:${ref.path} is empty or missing at ${rev}`);
  const skillMd = files.find((f) => f.rel === 'SKILL.md' && f.content);
  const fm = skillMd ? parseFrontmatter(skillMd.content.toString('utf8')) : {};
  const name = fm.name ?? ref.name;
  if (!isValidSkillName(name)) throw new CliError(EXIT.REFUSED, `${source.id}:${ref.path}: "${name}" is not a valid skill name`);
  const description = typeof fm.description === 'string' ? fm.description : '';
  if (!description || description.length > 1024) throw new CliError(EXIT.REFUSED, `${source.id}:${ref.path}: description missing or longer than 1024 characters`);
  return { source, revision: rev, name, description, files, path: ref.path, declared_version: fm.version ?? fm.metadata?.version ?? null };
}

/** Scanners from config plus a consent callback: recorded consent, or --yes (which records it). */
export function scannerSetup(env, { yes }) {
  const config = loadConfig(env);
  const scanners = createScanners(config, env);
  const consent = (scanner) => {
    if (config.security.consent?.[scanner.id]?.accepted) return true;
    if (!yes) return false;
    saveConsent(env, scanner.id);
    return true;
  };
  return { config, scanners, consent };
}
