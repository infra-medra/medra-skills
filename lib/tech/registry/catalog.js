// Technology index: technology → candidate skills in registered sources. Data only (catalog/technologies.json);
// a project or global technologies file may add entries. Adding a technology never needs code changes.
import path from 'node:path';
import { CATALOG_DIR, CliError, EXIT, globalHome, projectHome, readJson } from '../util.js';

export function loadTechnologies({ projectRoot = process.cwd(), env = process.env } = {}) {
  const map = new Map();
  const files = [
    path.join(CATALOG_DIR, 'technologies.json'),
    path.join(globalHome(env), 'technologies.json'),
    path.join(projectHome(projectRoot), 'technologies.json'),
  ];
  for (const file of files) {
    for (const t of readJson(file, { technologies: [] }).technologies ?? []) {
      const prev = map.get(t.id);
      // Later files extend an existing technology's skills; they do not replace it.
      if (prev) prev.skills = [...prev.skills, ...(t.skills ?? [])];
      else map.set(t.id, { aliases: [], skills: [], related: [], priority: 2, ...t });
    }
  }
  return map;
}

const norm = (s) => String(s).toLowerCase().replace(/[\s_.]+/g, '-');

/** Find one technology by id or alias. */
export function findTechnology(query, techs) {
  const q = norm(query);
  for (const t of techs.values()) {
    if (t.id === q || t.aliases.map(norm).includes(q) || norm(t.name) === q) return t;
  }
  return null;
}

/** Search technologies by id, alias, name or category; scored, best first. */
export function searchTechnologies(query, techs) {
  const q = norm(query);
  const hits = [];
  for (const t of techs.values()) {
    const fields = [t.id, ...t.aliases, norm(t.name)].map(norm);
    let score = 0;
    if (fields.includes(q)) score = 100;
    else if (fields.some((f) => f.startsWith(q))) score = 60;
    else if (fields.some((f) => f.includes(q))) score = 40;
    else if (t.category === q) score = 20;
    if (score) hits.push({ score: score - t.priority, tech: t });
  }
  return hits.sort((a, b) => b.score - a.score || a.tech.id.localeCompare(b.tech.id)).map((h) => h.tech);
}

/** Candidate skill refs for a technology id, with source validation. */
export function candidatesFor(techId, techs, sources) {
  const t = techs.get(techId);
  if (!t) throw new CliError(EXIT.USAGE, `unknown technology: ${techId}`);
  return t.skills.map((s) => {
    const source = sources.get(s.source);
    return { tech: t.id, source: s.source, path: s.path, name: path.posix.basename(s.path), source_known: !!source, trust: source?.trust ?? null };
  });
}
