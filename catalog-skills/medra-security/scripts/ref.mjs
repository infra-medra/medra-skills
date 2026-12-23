#!/usr/bin/env node
// Local lookup of security-standard identifiers for medra-security. Zero external dependencies (Node >= 20).
// Answers "which ASVS requirement ids / Top 10 risks / API risks / cheat sheets cover this topic" from pinned indexes
// (ids, titles, levels, links). They never carry the body text: read it at the link before quoting it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '0.9.0';
const HELP = `medra-security ref ${VERSION}
usage: node ref.mjs <standard> [<term>... | <id>] [--level 1|2|3] [--reqs] [--json]
  standard asvs | top10 (OWASP Top 10:2025) | api (API Security Top 10:2023) | cheatsheet (Cheat Sheet Series)
           | stride (S T R I D E, with starting points in the other standards) | sdl (Microsoft SDL practices)
           | attack (MITRE ATT&CK Enterprise) | find (asvs, top10, api and cheatsheet at once)
  <term>   words matched (all of them) against titles and topic aliases: "session", "oauth redirect", "sqli", "bola"
  <id>     asvs: V7, V7.2 or V7.2.1; top10: A05; api: API1; stride: S..E; sdl: design; attack: T1110, T1110.001 or TA0006
  --level  keep requirements up to that ASVS level (1 = baseline)
  --reqs   list every requirement id of each matching section (default: ids only for an id query)
  no term  lists the chapters`;

class CliError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function parseArgs(argv) {
  const opts = { std: null, terms: [], level: 3, reqs: false, json: false, version: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--reqs') opts.reqs = true;
    else if (a === '--version' || a === '-v' || a === '-V') opts.version = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--level' || a.startsWith('--level=')) {
      const val = Number(a.includes('=') ? a.slice(8) : argv[++i]);
      if (![1, 2, 3].includes(val)) throw new CliError(2, '--level must be 1, 2 or 3');
      opts.level = val;
    } else if (a.startsWith('-')) throw new CliError(2, `unknown option: ${a}`);
    else if (!opts.std) opts.std = a.toLowerCase();
    else opts.terms.push(a);
  }
  return opts;
}

const REFS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'references');
const STANDARDS = ['asvs', 'top10', 'api', 'cheatsheet', 'stride', 'sdl', 'attack', 'find'];
const readJson = (name) => { const file = path.join(REFS, name); try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new CliError(1, `cannot read ${file}: ${e.message}`); } };
const loadAsvs = () => readJson('asvs-index.json');
const loadOwasp = () => readJson('owasp-index.json');
const loadFrameworks = () => readJson('frameworks.json');
const loadAttack = () => readJson('attack-index.json');

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
/** A word matches a title token exactly, or as the start of a longer token ("inject" → "injection"), never from the middle ("rate" is not in "federated"). */
const hasWord = (text, w) => text.split(' ').some((t) => t === w || (w.length >= 4 && t.startsWith(w)));

/**
 * Topic words → ASVS chapter or section ids. Written for this skill from the section titles and checked against the
 * requirement text of the section each one points to; a word that is already in a title needs no entry.
 */
export const ALIASES = {
  jwt: ['V9'], jws: ['V9'], bearer: ['V9', 'V10.3'],
  oauth: ['V10'], oidc: ['V10'], openid: ['V10'], pkce: ['V10.2', 'V10.4'], redirect: ['V10.4'], consent: ['V10.7'], scope: ['V10'],
  sql: ['V1.2'], nosql: ['V1.2'], injection: ['V1.2'], command: ['V1.2'], ldap: ['V1.2'], xss: ['V1.2', 'V1.3'], encoding: ['V1', 'V1.2'], sanitize: ['V1.3'], deserialization: ['V1.5'], ssrf: ['V1.3', 'V13.2'],
  validation: ['V2.2'], logic: ['V2.3'], brute: ['V6.3'], ratelimit: ['V2.4'], rate: ['V2.4'], limiting: ['V2.4'], throttling: ['V2.4'], automation: ['V2.4'],
  mass: ['V15.3'], assignment: ['V15.3'], binding: ['V15.3'],
  csrf: ['V3.5', 'V3.3'], cors: ['V3.5'], csp: ['V3.4'], headers: ['V3.4'], clickjacking: ['V3.4'], origin: ['V3.5'], cookie: ['V3.3'], hsts: ['V3.4'],
  graphql: ['V4.3'], websocket: ['V4.4'], api: ['V4'],
  upload: ['V5.2'], download: ['V5.4'], file: ['V5'], storage: ['V5.3'],
  password: ['V6.2'], mfa: ['V6.5'], otp: ['V6.5', 'V6.6'], totp: ['V6.5'], recovery: ['V6.4'], reset: ['V6.4'], lockout: ['V6.3'], idp: ['V6.8'], sso: ['V6.8', 'V7.6'], federation: ['V7.6'],
  session: ['V7'], logout: ['V7.4'], timeout: ['V7.3'],
  authorization: ['V8'], idor: ['V8.2', 'V8.3'], bola: ['V8.2', 'V8.3'], tenant: ['V8'],
  crypto: ['V11'], encryption: ['V11.3'], hash: ['V11.4'], random: ['V11.5'], key: ['V11'],
  tls: ['V12'], https: ['V12.2'], mtls: ['V12.3'],
  secret: ['V13.3'], secrets: ['V13.3'], config: ['V13'], leak: ['V13.4'],
  privacy: ['V14'], pii: ['V14.2'], sensitive: ['V14.2'],
  dependency: ['V15.2'], dependencies: ['V15.2'], race: ['V15.4'], concurrency: ['V15.4'],
  log: ['V16'], logging: ['V16'], audit: ['V16.3'], error: ['V16.5'], verbose: ['V16.5'], stack: ['V16.5'], trace: ['V16.5'],
};

/** Topic words → item ids of the list standards. Same rule as ALIASES: words already in a title need no entry. */
export const LIST_ALIASES = {
  top10: {
    ssrf: ['A01'], idor: ['A01'], csrf: ['A01'], access: ['A01'], authorization: ['A01'],
    headers: ['A02'], config: ['A02'], debug: ['A02'],
    dependency: ['A03'], dependencies: ['A03'], sbom: ['A03'], npm: ['A03'], package: ['A03'], supply: ['A03'],
    crypto: ['A04'], encryption: ['A04'], hash: ['A04'], tls: ['A04'], random: ['A04'],
    sql: ['A05'], nosql: ['A05'], xss: ['A05'], command: ['A05'], ldap: ['A05'], template: ['A05'],
    threat: ['A06'], design: ['A06'],
    password: ['A07'], session: ['A07'], mfa: ['A07'], jwt: ['A07'], credential: ['A07'], login: ['A07'],
    deserialization: ['A08'], pipeline: ['A08'], ci: ['A08'],
    log: ['A09'], logging: ['A09'], audit: ['A09'], monitoring: ['A09'],
    error: ['A10'], exception: ['A10'], failopen: ['A10'],
  },
  api: {
    bola: ['API1'], object: ['API1', 'API3'],
    auth: ['API2'], jwt: ['API2'], token: ['API2'], password: ['API2'], brute: ['API2'],
    mass: ['API3'], assignment: ['API3'], property: ['API3'], excessive: ['API3'],
    rate: ['API4'], ratelimit: ['API4'], dos: ['API4'], quota: ['API4'],
    bfla: ['API5'], role: ['API5'], admin: ['API5'],
    business: ['API6'], automation: ['API6'],
    ssrf: ['API7'], cors: ['API8'], headers: ['API8'], config: ['API8'],
    inventory: ['API9'], version: ['API9'], deprecated: ['API9'],
    consume: ['API10'], upstream: ['API10'],
  },
  cheatsheet: {
    sqli: ['SQL_Injection_Prevention'], sql: ['SQL_Injection_Prevention', 'Query_Parameterization'], nosql: ['NoSQL_Security'],
    xss: ['Cross_Site_Scripting_Prevention', 'DOM_based_XSS_Prevention'], csrf: ['Cross-Site_Request_Forgery_Prevention'],
    idor: ['Insecure_Direct_Object_Reference_Prevention'], bola: ['Insecure_Direct_Object_Reference_Prevention', 'Authorization'],
    jwt: ['JSON_Web_Token'], ssrf: ['Server_Side_Request_Forgery_Prevention'], xxe: ['XML_External_Entity_Prevention'],
    upload: ['File_Upload'], password: ['Password_Storage', 'Forgot_Password', 'Authentication'], mfa: ['Multifactor_Authentication'],
    passkey: ['Passkey_Security'], webauthn: ['Passkey_Security'], session: ['Session_Management'], oauth: ['OAuth2'],
    tls: ['Transport_Layer_Security', 'TLS_Cipher_String', 'Transport_Layer_Protection'],
    secret: ['Secrets_Management', 'Cloud_Secrets_Management'], secrets: ['Secrets_Management', 'Cloud_Secrets_Management'],
    cors: ['CORS_Security'], csp: ['Content_Security_Policy'], redirect: ['Unvalidated_Redirects_and_Forwards'],
    ratelimit: ['Denial_of_Service', 'Bot_Management_and_Anti-Automation'], rate: ['Denial_of_Service', 'Bot_Management_and_Anti-Automation'], limiting: ['Denial_of_Service'], throttling: ['Denial_of_Service'], dos: ['Denial_of_Service'], tenant: ['Multi_Tenant_Security'],
    dotnet: ['DotNet_Security'], command: ['OS_Command_Injection_Defense'], traversal: ['Path_Traversal_Prevention'],
    deserialization: ['Deserialization'], logging: ['Logging', 'Logging_Vocabulary'], error: ['Error_Handling'],
    crypto: ['Cryptographic_Storage', 'Key_Management'], dependency: ['Vulnerable_Dependency_Management', 'Software_Supply_Chain_Security', 'Dependency_Graph_SBOM'],
    sbom: ['Dependency_Graph_SBOM'], ci: ['CI_CD_Security', 'GitHub_Actions_Security'], threat: ['Threat_Modeling'],
    rest: ['REST_Security'], api: ['REST_Security', 'Web_Service_Security'], mass: ['Mass_Assignment'], docker: ['Docker_Security'],
    kubernetes: ['Kubernetes_Security'], llm: ['LLM_Prompt_Injection_Prevention'],
  },
};

/** Items of a list standard (Top 10, API Top 10, cheat sheets) whose title or alias holds every term (or one, with `any`), or whose id is the query. */
export function listLookup(items, aliases, terms, any = false) {
  const query = terms.join(' ').trim();
  const byId = items.filter((i) => i.id.toLowerCase() === query.toLowerCase());
  if (byId.length) return byId;
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const found = [];
  for (const i of items) {
    const title = norm(`${i.id.replace(/_/g, ' ')} ${i.name}`);
    const matched = words.filter((w) => hasWord(title, w) || (aliases[w] ?? []).includes(i.id));
    if (any ? matched.length > 0 : matched.length === words.length) found.push(any ? { ...i, matched } : i);
  }
  return found;
}

/** Chapters or sections whose title holds every term, or whose id starts with an id-shaped query. */
export function lookup(index, terms, level = 3, any = false) {
  const query = terms.join(' ').trim();
  const idMatch = /^(?:v?\d+(?:\.\d+)*-)?v?(\d+(?:\.\d+){0,2})$/i.exec(query.replace(/^v\d+\.\d+\.\d+-/i, ''));
  const wanted = idMatch ? `V${idMatch[1]}` : null;
  const words = wanted ? [] : norm(query).split(' ').filter(Boolean);
  const hits = [];
  for (const ch of index.chapters) {
    for (const sec of ch.sections) {
      const reqs = sec.reqs.filter(([, l]) => l <= level);
      if (!reqs.length) continue;
      const idOk = wanted && (sec.id === wanted || sec.id.startsWith(`${wanted}.`) || ch.id === wanted || reqs.some(([r]) => r === wanted || r.startsWith(`${wanted}.`)));
      const text = norm(`${ch.name} ${sec.name}`);
      const inScope = (t) => ch.id === t || sec.id === t || sec.id.startsWith(`${t}.`);
      const matched = words.filter((w) => hasWord(text, w) || (ALIASES[w] ?? []).some(inScope));
      const wordsOk = words.length > 0 && (any ? matched.length > 0 : matched.length === words.length);
      if (idOk || wordsOk) {
        const own = wanted && reqs.some(([r]) => r === wanted || r.startsWith(`${wanted}.`)) && !(sec.id === wanted || ch.id === wanted || sec.id.startsWith(`${wanted}.`));
        hits.push({ chapter: `${ch.id} ${ch.name}`, section: sec.id, title: sec.name, requirements: own ? reqs.filter(([r]) => r === wanted || r.startsWith(`${wanted}.`)) : reqs, ...(any ? { matched } : {}) });
      }
    }
  }
  return hits;
}

const q = (opts) => opts.terms.join(' ');

function asvsCommand(opts) {
  const index = loadAsvs();
  const cite = `${index.standard} ${index.version}`;
  if (!opts.terms.length) {
    const chapters = index.chapters.map((c) => ({ id: c.id, name: c.name, sections: c.sections.length, requirements: c.sections.reduce((n, s) => n + s.reqs.length, 0) }));
    if (opts.json) console.log(JSON.stringify({ standard: cite, source: index.source, chapters }, null, 2));
    else console.log(`${cite} (${index.requirements} requirements)\n${chapters.map((c) => `${c.id.padEnd(4)} ${c.name} (${c.requirements})`).join('\n')}\nsource: ${index.source}`);
    return;
  }
  let hits = lookup(index, opts.terms, opts.level);
  let loose = false;
  if (!hits.length && opts.terms.length > 1) { hits = lookup(index, opts.terms, opts.level, true); loose = hits.length > 0; }
  if (opts.json) { console.log(JSON.stringify({ standard: cite, source: index.source, query: q(opts), level: opts.level, matches: hits }, null, 2)); return; }
  console.log(asvsText(cite, index.source, opts, hits, loose));
}

function asvsText(cite, source, opts, hits, loose, max = Infinity) {
  if (!hits.length) return `no ${cite} section matches "${q(opts)}"${opts.level < 3 && lookup(loadAsvs(), opts.terms, 3).length ? ` at level ≤ ${opts.level}, but it does at a higher level: run it without --level` : '; run `asvs` without a term to list the chapters'}`;
  const shown = hits.slice(0, max);
  const lines = [`${cite}: ${hits.length} section${hits.length > 1 ? 's' : ''} for "${q(opts)}" (level ≤ ${opts.level})${loose ? '; none matched every word: each result says which word it matched, drop the ones for a word that is not your topic' : ''}`];
  for (const h of shown) {
    lines.push(`${h.section}  ${h.title}  [${h.chapter}]${h.matched ? `  (matched: ${h.matched.join(', ')})` : ''}`);
    const full = opts.reqs || /^v?\d/i.test(opts.terms[0]);
    lines.push(`  ${full ? h.requirements.map(([r, l]) => `${r} (L${l})`).join(', ') : (h.requirements.length === 1 ? h.requirements[0][0] : `${h.requirements.length} requirements, ${h.requirements[0][0]}…${h.requirements.at(-1)[0]}`)}`);
  }
  if (hits.length > shown.length) lines.push(`… ${hits.length - shown.length} more; narrow the terms`);
  lines.push(`read the wording at ${source} before quoting a requirement`);
  return lines.join('\n');
}

const LIST_TITLES = { top10: (l) => `OWASP Top 10:${l.edition}`, api: (l) => `OWASP API Security Top 10:${l.edition}`, cheatsheet: () => 'OWASP Cheat Sheet Series' };

function pick(opts, std, max = Infinity) {
  const owasp = loadOwasp();
  const list = owasp[std === 'cheatsheet' ? 'cheatsheets' : std];
  const title = LIST_TITLES[std](list);
  if (!opts.terms.length) return { title, source: list.source, items: list.items, hits: list.items, loose: false, total: list.items.length };
  let hits = listLookup(list.items, LIST_ALIASES[std], opts.terms);
  let loose = false;
  if (!hits.length && opts.terms.length > 1) { hits = listLookup(list.items, LIST_ALIASES[std], opts.terms, true); loose = hits.length > 0; }
  return { title, source: list.source, hits, loose, total: list.items.length, shown: hits.slice(0, max) };
}

function listText(r, opts, max) {
  if (!opts.terms.length) return `${r.title} (${r.total})\n${r.hits.map((i) => `${i.id}  ${i.name}`).join('\n')}\nsource: ${r.source}`;
  if (!r.hits.length) return `no ${r.title} entry matches "${q(opts)}"; run the standard without a term to list it`;
  const shown = r.hits.slice(0, max);
  const lines = [`${r.title}: ${r.hits.length} for "${q(opts)}"${r.loose ? '; none matched every word: each result says which word it matched, drop the ones for a word that is not your topic' : ''}`];
  for (const i of shown) lines.push(`${i.id}  ${i.name}${i.matched ? `  (matched: ${i.matched.join(', ')})` : ''}\n  ${i.url}`);
  if (r.hits.length > shown.length) lines.push(`… ${r.hits.length - shown.length} more; narrow the terms`);
  return lines.join('\n');
}

function listCommand(opts) {
  const r = pick(opts, opts.std);
  if (opts.json) { console.log(JSON.stringify({ standard: r.title, source: r.source, query: q(opts), matches: r.hits }, null, 2)); return; }
  console.log(listText(r, opts, 15));
}

/** One call over every standard: the few best matches of each, for "what covers this topic". */
function findCommand(opts) {
  if (!opts.terms.length) throw new CliError(2, 'find needs a topic: node ref.mjs find <term>...');
  const index = loadAsvs();
  let a = lookup(index, opts.terms, opts.level);
  let aLoose = false;
  if (!a.length && opts.terms.length > 1) { a = lookup(index, opts.terms, opts.level, true); aLoose = a.length > 0; }
  const lists = ['top10', 'api', 'cheatsheet'].map((std) => ({ std, ...pick(opts, std) }));
  if (opts.json) {
    console.log(JSON.stringify({ query: q(opts), asvs: { standard: `${index.standard} ${index.version}`, source: index.source, matches: a }, ...Object.fromEntries(lists.map((r) => [r.std, { standard: r.title, source: r.source, matches: r.hits }])) }, null, 2));
    return;
  }
  const parts = [asvsText(`${index.standard} ${index.version}`, index.source, opts, a, aLoose, 6)];
  for (const r of lists) parts.push(listText(r, opts, r.std === 'cheatsheet' ? 6 : 4));
  console.log(parts.join('\n\n'));
}


function strideCommand(opts) {
  const fw = loadFrameworks().stride;
  const owasp = loadOwasp();
  const name = (std, id) => { const l = owasp[std === 'cheatsheets' ? 'cheatsheets' : std].items.find((i) => i.id === id); return l ? `${id} ${l.name}` : id; };
  const all = fw.items;
  const t = q(opts).toLowerCase();
  const exact = all.filter((i) => i.id.toLowerCase() === t);
  const hits = !opts.terms.length ? all : exact.length ? exact : all.filter((i) => norm(i.name).includes(norm(t)) || norm(i.ask).includes(norm(t)));
  if (opts.json) { console.log(JSON.stringify({ standard: 'STRIDE', source: fw.source, matches: hits }, null, 2)); return; }
  if (!hits.length) { console.log(`no STRIDE category matches "${q(opts)}"; run \`stride\` without a term to list them`); return; }
  if (!opts.terms.length) { console.log(`STRIDE (${all.length})\n${all.map((i) => `${i.id}  ${i.name}: ${i.ask}`).join('\n')}\nsource: ${fw.source}`); return; }
  for (const i of hits) {
    console.log(`${i.id}  ${i.name}\n  ask: ${i.ask}\n  ASVS 5.0.0: ${i.asvs.join(', ')}\n  Top 10:2025: ${i.top10.join(', ') || '-'}   API Top 10:2023: ${i.api.join(', ') || '-'}\n  cheat sheets: ${i.cheatsheets.map((c) => name('cheatsheets', c).replace(/^\S+ /, '')).join('; ')}`);
  }
  console.log(`starting points, not a mapping the standards publish; read the definition at ${fw.source}`);
}

function sdlCommand(opts) {
  const fw = loadFrameworks().sdl;
  const t = norm(q(opts));
  const hits = opts.terms.length ? fw.items.filter((i) => i.id === t || norm(i.name).includes(t) || norm(i.what).includes(t)) : fw.items;
  if (opts.json) { console.log(JSON.stringify({ standard: 'Microsoft SDL', source: fw.source, matches: hits }, null, 2)); return; }
  if (!hits.length) { console.log(`no SDL practice matches "${q(opts)}"; run \`sdl\` without a term to list them`); return; }
  console.log(`Microsoft SDL (${hits.length}${opts.terms.length ? ` for "${q(opts)}"` : ''})\n${hits.map((i) => `${i.id}  ${i.name}: ${i.what}\n  in medra-security: ${i.use}\n  ${fw.source}#${i.id}`).join('\n')}`);
}

function attackCommand(opts) {
  const d = loadAttack();
  const tactic = (id) => d.tactics.find((t) => t.id === id)?.name ?? id;
  const ref = (t) => `${t[0]}  ${t[1]}  [${t[2].map(tactic).join(', ')}]`;
  const url = (id) => `${d.source}techniques/${id.replace('.', '/')}/`;
  const parents = d.techniques.filter((t) => !t[0].includes('.'));
  let hits;
  let head;
  const query = q(opts);
  if (!opts.terms.length) {
    if (opts.json) { console.log(JSON.stringify({ standard: `MITRE ATT&CK Enterprise v${d.version}`, source: d.source, tactics: d.tactics }, null, 2)); return; }
    console.log(`MITRE ATT&CK Enterprise v${d.version}: ${d.tactics.length} tactics, ${parents.length} techniques, ${d.techniques.length - parents.length} sub-techniques\n${d.tactics.map((t) => `${t.id}  ${t.name} (${parents.filter((p) => p[2].includes(t.id)).length})`).join('\n')}\n${d.notice}`);
    return;
  }
  if (/^TA\d{4}$/i.test(query)) { const id = query.toUpperCase(); hits = parents.filter((t) => t[2].includes(id)); head = `${tactic(id)} (${id})`; }
  else if (/^T\d{4}(\.\d{3})?$/i.test(query)) { const id = query.toUpperCase(); hits = d.techniques.filter((t) => t[0] === id || (!id.includes('.') && t[0].startsWith(`${id}.`))); head = id; }
  else {
    const words = norm(query).split(' ').filter(Boolean);
    const tac = d.tactics.find((t) => norm(t.name) === norm(query));
    if (tac) { hits = parents.filter((t) => t[2].includes(tac.id)); head = `${tac.name} (${tac.id})`; }
    else { hits = d.techniques.filter((t) => words.every((w) => norm(t[1]).includes(w))); head = `"${query}"`; }
  }
  if (opts.json) { console.log(JSON.stringify({ standard: `MITRE ATT&CK Enterprise v${d.version}`, source: d.source, query, matches: hits.map((t) => ({ id: t[0], name: t[1], tactics: t[2].map(tactic), url: url(t[0]) })), notice: d.notice }, null, 2)); return; }
  if (!hits.length) { console.log(`no ATT&CK technique matches "${query}"; run \`attack\` without a term to list the tactics`); return; }
  const shown = hits.slice(0, 15);
  console.log([`ATT&CK v${d.version}: ${hits.length} for ${head}`, ...shown.map((t) => `${ref(t)}\n  ${url(t[0])}`), ...(hits.length > shown.length ? [`… ${hits.length - shown.length} more; narrow the terms`] : []), d.notice].join('\n'));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) { console.log(VERSION); return; }
  if (opts.help || !opts.std) { console.log(HELP); return; }
  if (opts.std === 'cheatsheets') opts.std = 'cheatsheet';
  if (!STANDARDS.includes(opts.std)) throw new CliError(2, `unknown standard "${opts.std}"; available: ${STANDARDS.join(', ')}`);
  if (opts.std === 'asvs') asvsCommand(opts);
  else if (opts.std === 'find') findCommand(opts);
  else if (opts.std === 'stride') strideCommand(opts);
  else if (opts.std === 'sdl') sdlCommand(opts);
  else if (opts.std === 'attack') attackCommand(opts);
  else listCommand(opts);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) {
    if (e instanceof CliError) { console.error(`error: ${e.message}`); process.exit(e.code); }
    throw e;
  }
}
