// The only network calls of the MCP manager:
// - the SSE upgrade probe (docs/mcp/DESIGN.md §7a): unauthenticated MCP `initialize` requests to the same host;
// - `outdated`: package metadata from the npm and PyPI registries.
// Neither sends anything from the definition (no headers, no env values) or about the project.
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';

const INIT = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'medra-skills-probe', version: '1' } } });

/**
 * One HTTP request without keep-alive (fetch would keep the CLI process alive on an idle socket). Reads at most
 * `maxBytes` of the body and never follows redirects. → { status, headers, body } or { status: 0, error }.
 */
export function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 5000, maxBytes = 64 * 1024 } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { resolve({ status: 0, error: 'invalid url' }); return; }
    const lib = u.protocol === 'https:' ? https : http;
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const req = lib.request(u, { method, agent: false, headers: { connection: 'close', 'user-agent': 'medra-skills', ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      const chunks = [];
      let size = 0;
      const end = () => { finish({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }); res.destroy(); };
      res.on('data', (c) => { chunks.push(c); size += c.length; if (size >= maxBytes || /text\/event-stream/.test(res.headers['content-type'] ?? '')) end(); });
      res.on('end', end);
      res.on('error', end);
    });
    const timer = setTimeout(() => { req.destroy(); finish({ status: 0, error: 'timeout' }); }, timeoutMs);
    req.on('error', (e) => finish({ status: 0, error: e.code ?? e.message }));
    if (body) req.write(body);
    req.end();
  });
}

async function post(url, { timeoutMs }) {
  const r = await request(url, { method: 'POST', timeoutMs, body: INIT, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
  return r.status ? { status: r.status, auth: !!r.headers['www-authenticate'], body: r.body } : { status: 0, error: r.error };
}

const isInitResult = (body) => /"result"\s*:\s*\{[\s\S]*"(protocolVersion|serverInfo)"/.test(body);

/**
 * Look for the Streamable HTTP endpoint of an SSE server.
 * → { verdict: found | found-auth | inconclusive | not-found, url?, tried: [{ url, result }], note? }
 */
export async function probeSse(sseUrl, { timeoutMs = 5000 } = {}) {
  const u = new URL(sseUrl);
  const candidates = [];
  if (/\/sse\/?$/.test(u.pathname)) {
    const v = new URL(u.href);
    v.pathname = u.pathname.replace(/\/sse\/?$/, '/mcp');
    v.search = '';
    candidates.push(v.href);
  }
  // Providers that retired SSE may say where the new endpoint is (DeepWiki, Cloudflare: 410 with JSON).
  const g = await request(u.href, { method: 'GET', timeoutMs, headers: { accept: 'text/event-stream' }, maxBytes: 4096 });
  if (g.status === 410) {
    const hints = [...g.body.matchAll(/https?:\/\/[^\s"'<>]+|"endpoint"\s*:\s*"(\/[^"]+)"/g)].map((m) => m[1] ?? m[0]);
    for (const h of hints) {
      try {
        const c = new URL(h, u.origin);
        if (c.origin === u.origin && !candidates.includes(c.href) && c.href !== u.href) candidates.push(c.href);
      } catch { /* not a URL */ }
    }
  }
  candidates.push(u.href);

  const tried = [];
  let authCandidate = null;
  for (const c of candidates) {
    const r = await post(c, { timeoutMs });
    tried.push({ url: c, result: r.error ?? r.status });
    if (r.status === 200 && isInitResult(r.body)) return { verdict: 'found', url: c, tried };
    if ((r.status === 401 || r.status === 403) && r.auth && c !== u.href && !authCandidate) authCandidate = c;
  }
  if (authCandidate) {
    // An auth gate that answers 401 on any path proves nothing: calibrate on a path that cannot exist.
    const cal = new URL(authCandidate);
    cal.pathname = `${cal.pathname.replace(/\/[^/]*$/, '')}/medra-probe-${crypto.randomBytes(4).toString('hex')}`;
    const r = await post(cal.href, { timeoutMs });
    tried.push({ url: cal.href, result: r.error ?? r.status, calibration: true });
    if (!(r.status === 401 || r.status === 403)) return { verdict: 'found-auth', url: authCandidate, tried };
    return { verdict: 'inconclusive', url: authCandidate, tried, note: 'the host asks for authentication on any path, so the probe cannot tell whether a Streamable HTTP endpoint exists' };
  }
  if (tried.every((t) => typeof t.result !== 'number')) return { verdict: 'not-found', tried, note: 'host unreachable (offline?)' };
  return { verdict: 'not-found', tried };
}

/** Latest published version of a package. kind: npm | pypi. */
export async function latestVersion(kind, name, { env = process.env, timeoutMs = 10000 } = {}) {
  const url = kind === 'npm'
    ? `${(env.MEDRA_MCP_NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '')}/${name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name)}/latest`
    : `${(env.MEDRA_MCP_PYPI_URL || 'https://pypi.org/pypi').replace(/\/$/, '')}/${encodeURIComponent(name.replace(/\[.*\]$/, ''))}/json`;
  const r = await request(url, { timeoutMs, headers: { accept: 'application/json' }, maxBytes: 8 << 20 });
  if (r.status !== 200) throw new Error(r.status ? `${kind} registry answered ${r.status} for ${name}` : `${kind} registry unreachable (${r.error})`);
  let j;
  try { j = JSON.parse(r.body); } catch { throw new Error(`${kind} registry returned invalid JSON for ${name}`); }
  const v = kind === 'npm' ? j.version : j.info?.version;
  if (!v) throw new Error(`${kind} registry returned no version for ${name}`);
  return v;
}
