// Prototype of DESIGN.md §7a: find a Streamable HTTP endpoint for an SSE URL.
const candidates = (u) => { const url = new URL(u); const out = [url.href]; if (/\/sse\/?$/.test(url.pathname)) { const v = new URL(url.href); v.pathname = url.pathname.replace(/\/sse\/?$/, '/mcp'); out.push(v.href); } return out; };
async function probe(u) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'medra-skills-probe', version: '0' } } });
  try {
    const r = await fetch(u, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body });
    const ct = r.headers.get('content-type') || ''; const wa = r.headers.get('www-authenticate');
    let text = ''; try { const rd = r.body?.getReader(); if (rd) { const { value } = await Promise.race([rd.read(), new Promise((_, j) => setTimeout(() => j(new Error('body timeout')), 3000))]); text = Buffer.from(value || []).toString('utf8').slice(0, 400); rd.cancel().catch(() => {}); } } catch {}
    const isInit = /"result"\s*:\s*\{[^]*"(protocolVersion|serverInfo)"/.test(text);
    let verdict = 'not-found';
    if (r.status === 200 && isInit) verdict = 'FOUND';
    else if ((r.status === 401 || r.status === 403) && wa) verdict = 'FOUND(auth)';
    else if (r.status >= 300 && r.status < 400) verdict = 'redirect:' + r.headers.get('location');
    return `${r.status} ${ct.split(';')[0]} ${wa ? 'WWW-Auth ' : ''}→ ${verdict}${verdict === 'not-found' ? ' | ' + text.replace(/\s+/g, ' ').slice(0, 90) : ''}`;
  } catch (e) { return `error ${e.name}: ${e.message} → not-found`; }
}
for (const u of process.argv.slice(2)) { console.log('# ' + u); for (const c of candidates(u)) console.log('   ' + c + '  ' + await probe(c)); }
