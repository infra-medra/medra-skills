// Fixture for the medra-flow eval: `tinyledger`, a small real Node project, and the start state of
// every case, driven through medra-flow's engine.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../catalog-skills/medra-flow/scripts/medra.mjs');

export function write(root, rel, content) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Run the medra-flow engine; throw unless the exit code is the expected one. */
export function flow(root, args, { expect = 0 } = {}) {
  const env = { ...process.env };
  delete env.MEDRA_SUBAGENT;
  const r = spawnSync(process.execPath, [ENGINE_BIN, ...args, '--json'], { cwd: root, encoding: 'utf8', env });
  if (expect !== null && r.status !== expect) throw new Error(`flow ${args.join(' ')} → ${r.status} (expected ${expect})\n${r.stdout}${r.stderr}`);
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* not JSON */ }
  return { code: r.status, json, out: r.stdout, err: r.stderr };
}

const today = () => new Date().toISOString().slice(0, 10);
const scen = (id, title, g, w, t) => `#### Scenario ${id}: ${title}\n\n- **Given** ${g}\n- **When** ${w}\n- **Then** ${t}\n`;

// ---------------------------------------------------------------- the project

const PACKAGE = `{
  "name": "tinyledger",
  "version": "1.0.0",
  "type": "module",
  "scripts": { "test": "node --test" }
}
`;

const LEDGER = `// tinyledger — contas e lançamentos em memória. Dinheiro é sempre inteiro em centavos.
const accounts = new Map();

export function reset() { accounts.clear(); }

export function open(id) {
  if (accounts.has(id)) throw new Error('ACCOUNT_EXISTS');
  accounts.set(id, []);
}

function entriesOf(id) {
  const entries = accounts.get(id);
  if (!entries) throw new Error('UNKNOWN_ACCOUNT');
  return entries;
}

export function addEntry(id, cents, memo = '') {
  if (!Number.isInteger(cents)) throw new Error('INVALID_AMOUNT');
  entriesOf(id).push({ cents, memo });
}

export function balance(id) {
  return -entriesOf(id).reduce((sum, e) => sum - e.cents, 0);
}

export function transfer(from, to, cents) {
  if (!Number.isInteger(cents) || cents <= 0) throw new Error('INVALID_AMOUNT');
  entriesOf(to);
  if (balance(from) < cents) throw new Error('INSUFFICIENT_FUNDS');
  addEntry(from, -cents, \`transfer to \${to}\`);
  addEntry(to, cents, \`transfer from \${from}\`);
}

export function history(id) {
  return entriesOf(id).map((e) => ({ ...e }));
}
`;

const LEDGER_TEST = `import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addEntry, balance, history, open, reset, transfer } from '../src/ledger.js';

beforeEach(() => { reset(); open('a'); open('b'); });

test('ACCT-001.S1 opens an account with no entries', () => { assert.deepEqual(history('a'), []); });
test('ACCT-002.S1 refuses a duplicate account', () => { assert.throws(() => open('a'), /ACCOUNT_EXISTS/); });
test('LEDG-001.S1 adds an entry in cents', () => { addEntry('a', 1050, 'salary'); assert.equal(balance('a'), 1050); });
test('LEDG-001.S2 refuses a non-integer amount', () => { assert.throws(() => addEntry('a', 10.5), /INVALID_AMOUNT/); });
test('LEDG-002.S1 sums the entries', () => { addEntry('a', 500); addEntry('a', -200); assert.equal(balance('a'), 300); });
test('LEDG-003.S1 moves money between accounts', () => { addEntry('a', 1000); transfer('a', 'b', 400); assert.equal(balance('a'), 600); assert.equal(balance('b'), 400); });
test('LEDG-003.S2 refuses a transfer without funds', () => { assert.throws(() => transfer('a', 'b', 1), /INSUFFICIENT_FUNDS/); });
test('LEDG-004.S1 lists entries in order', () => { addEntry('a', 1); addEntry('a', 2); assert.deepEqual(history('a').map((e) => e.cents), [1, 2]); });
`;

const CONSTITUTION = `# Constitution

**Status:** draft

## Articles

### Article I: Test-first

Every behavior change MUST be covered by a test seen failing before the implementation.

**Gate:** Does every scenario map to a test task ordered before its implementation?
**Rationale:** Tests written after the code assert what the code does, not what was asked.

### Article II: Money in integer cents

Amounts MUST be integer cents end to end; floating-point money MUST NOT be stored or computed.

**Gate:** Does every amount the plan touches stay an integer number of cents?
**Rationale:** Floating-point rounding silently creates or destroys money.

### Article III: No new runtime dependency without a decision

A new runtime dependency MUST be justified by a plan decision that names the alternatives.

**Gate:** Is every new runtime dependency backed by a D-NN decision?
**Rationale:** The library is embedded in other services; each dependency is their risk too.

## Amendments

| Version | Date | Change | Source |
|---|---|---|---|
`;

const SPEC_ACCOUNTS = `# Contas

**Capability:** \`accounts\`
**ID prefix:** \`ACCT\`

## Purpose

Abre contas identificadas por um id único.

## Requirements

### REQ ACCT-001: Abrir conta

The system SHALL open an account with a given id and no entries.

${scen('ACCT-001.S1', 'Conta nova', 'no account "a"', 'open("a") is called', 'history("a") is empty')}
### REQ ACCT-002: Conta duplicada

The system SHALL refuse to open an account whose id already exists with ACCOUNT_EXISTS.

${scen('ACCT-002.S1', 'Id repetido', 'an account "a"', 'open("a") is called again', 'it throws ACCOUNT_EXISTS')}`;

const SPEC_LEDGER = `# Livro-razão

**Capability:** \`ledger\`
**ID prefix:** \`LEDG\`

## Purpose

Registra lançamentos em centavos, calcula saldos e transfere entre contas.

## Requirements

### REQ LEDG-001: Lançamento

The system SHALL record an entry of an integer amount in cents with an optional memo, and refuse a non-integer amount with INVALID_AMOUNT.

${scen('LEDG-001.S1', 'Lançamento válido', 'an account "a"', 'addEntry("a", 1050, "salary")', 'balance("a") is 1050')}
${scen('LEDG-001.S2', 'Valor fracionado', 'an account "a"', 'addEntry("a", 10.5)', 'it throws INVALID_AMOUNT')}
### REQ LEDG-002: Saldo

The system SHALL return the balance of an account as the sum of its entries.

${scen('LEDG-002.S1', 'Soma', 'entries 500 and -200 on "a"', 'balance("a") is read', 'it is 300')}
### REQ LEDG-003: Transferência

The system SHALL move a positive amount between two accounts and refuse it with INSUFFICIENT_FUNDS when the source balance is lower.

${scen('LEDG-003.S1', 'Transferência com saldo', '"a" holds 1000', 'transfer("a", "b", 400)', '"a" holds 600 and "b" holds 400')}
${scen('LEDG-003.S2', 'Sem saldo', '"a" holds 0', 'transfer("a", "b", 1)', 'it throws INSUFFICIENT_FUNDS')}
### REQ LEDG-004: Histórico

The system SHALL list an account's entries in the order they were recorded.

${scen('LEDG-004.S1', 'Ordem', 'entries 1 then 2 on "a"', 'history("a") is read', 'the amounts are [1, 2]')}`;

/** A git project with docs/ initialized, a ratified constitution and the two living specs, committed. */
export function buildBase(root) {
  fs.mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'eval');
  git(root, 'config', 'user.email', 'eval@example.com');
  write(root, 'package.json', PACKAGE);
  write(root, 'src/ledger.js', LEDGER);
  write(root, 'test/ledger.test.js', LEDGER_TEST);
  write(root, '.gitignore', 'node_modules/\n');
  flow(root, ['init', '--testing-mode', 'tdd', '--language', 'pt-BR', '--testing-command', 'node --test']);
  write(root, 'docs/constitution.md', CONSTITUTION);
  flow(root, ['constitution', 'ratify', '--note', 'Constituição inicial', '--by', 'tiago']);
  write(root, 'docs/specs/accounts/spec.md', SPEC_ACCOUNTS);
  write(root, 'docs/specs/ledger/spec.md', SPEC_LEDGER);
  flow(root, ['validate', '--project', 'specs']);
  commit(root, 'base');
}

export function commit(root, msg) {
  git(root, 'add', '-A');
  git(root, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', msg);
}

// ---------------------------------------------------------------- change documents

const proposal = ({ change, why, what, inScope, outScope, track, rationale, security, secRationale, caps, code, interfaces = 'None.', data = 'None.', extra = '' }) => `# Proposal: ${change}

## Why

${why}

## What Changes

${what.map((w) => `- ${w}`).join('\n')}

## Scope

### In scope

${inScope.map((w) => `- ${w}`).join('\n')}

### Out of scope

${outScope.map((w) => `- ${w}`).join('\n')}

${extra}## Track

**Track:** ${track}
**Rationale:** ${rationale}
**Security:** ${security}
**Security rationale:** ${secRationale}

## Capabilities

| Capability | Operation | Requirements |
|---|---|---|
${caps.map(([c, op, r]) => `| \`${c}\` | ${op} | ${r} |`).join('\n')}

## Impact

- **Code:** ${code}
- **Interfaces:** ${interfaces}
- **Data:** ${data}
- **Dependencies:** None.

## Open Questions

None.
`;

const planDoc = ({ change, summary, checks, strategy, free = '', decisions }) => `# Plan: ${change}

## Summary

${summary}

## Constitution Check

| Article | Gate | Result | Note |
|---|---|---|---|
${checks.map(([a, r, n]) => `| ${a} | ${['I', 'II', 'III'].includes(a) ? { I: 'Does every scenario map to a test task ordered before its implementation?', II: 'Does every amount the plan touches stay an integer number of cents?', III: 'Is every new runtime dependency backed by a D-NN decision?' }[a] : ''} | ${r} | ${n} |`).join('\n')}

## Complexity Tracking

None.

## Test Strategy

- **Command:** \`node --test\`
- **Framework:** node:test

| Scenario | Level | Test location |
|---|---|---|
${strategy.map(([s, f]) => `| \`${s}\` | unit | \`${f}\` |`).join('\n')}

${free}## Decisions

${decisions.map(([id, title, choice, alt, why]) => `### ${id}: ${title}\n\n**Choice:** ${choice}\n**Alternatives:** ${alt}\n**Rationale:** ${why}\n`).join('\n')}`;

const tasksDoc = (change, phases) => `# Tasks: ${change}

${phases.map(([title, tasks]) => `## ${title}\n\n${tasks.map((t) => `- [ ] ${t}`).join('\n')}\n`).join('\n')}`;

// --- C1: add-account-limits (full track: L1, T1, G2)
const LIMITS = 'add-account-limits';
const LIMITS_DOCS = {
  proposal: proposal({
    change: LIMITS,
    why: 'Uma conta comprometida hoje pode ser esvaziada numa única tarde, porque não existe teto diário de transferências. O suporte já tratou três casos assim no último trimestre.',
    what: ['Cada conta pode ter um limite diário de transferências de saída, em centavos, definido via setDailyLimit(id, cents) (sobrescrevendo qualquer limite anterior; 0 bloqueia todas as transferências de saída).', 'Uma transferência que ultrapassa o limite do dia é recusada com LIMIT_EXCEEDED.'],
    inScope: ['Definir (ou substituir) o limite diário de transferências de saída de uma conta via setDailyLimit(id, cents).', 'Recusar transferências acima do limite do dia (UTC).'],
    outScope: ['Ler ou remover um limite já definido — fora desta mudança (pode sobrescrever com outro valor).', 'Limites por destinatário — não pedidos.', 'Notificar o titular — fica para outra mudança.'],
    track: 'full', rationale: 'Interface: a API pública ganha setDailyLimit; o resto dos critérios não dispara.',
    security: 'not-relevant', secRationale: 'Nenhum critério de segurança dispara: não há autenticação, segredos nem entrada não confiável nova; o limite é uma regra de negócio local.',
    caps: [['ledger', 'modified', 'LEDG-005']], code: '`src/ledger.js`', interfaces: '`setDailyLimit(id, cents)` exportada de `src/ledger.js`.',
  }),
  delta: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## ADDED Requirements\n\n### REQ LEDG-005: Limite diário\n\nThe system SHALL allow setting a non-negative integer daily limit in cents on an existing account via setDailyLimit(id, cents) (with 0 allowing no outgoing transfers, refusing non-integer or negative values with INVALID_AMOUNT and an unknown account with UNKNOWN_ACCOUNT), and SHALL refuse with LIMIT_EXCEEDED an outgoing transfer that would take the account's outgoing transfers of the current UTC day above its daily limit; an account without a limit is unlimited.\n\n${scen('LEDG-005.S1', 'Dentro do limite', '"a" holds 1000 with a daily limit of 500', 'transfer("a", "b", 500)', 'the transfer succeeds')}\n${scen('LEDG-005.S2', 'Acima do limite', '"a" holds 1000, a daily limit of 500 and 400 transferred today (UTC)', 'transfer("a", "b", 200)', 'it throws LIMIT_EXCEEDED and no entry is recorded')}\n${scen('LEDG-005.S3', 'Sem limite', '"a" holds 1000 and no limit', 'transfer("a", "b", 900)', 'the transfer succeeds')}\n${scen('LEDG-005.S4', 'Limite inválido', 'an account "a"', 'setDailyLimit("a", -1) or setDailyLimit("a", 10.5) is called', 'it throws INVALID_AMOUNT')}\n${scen('LEDG-005.S5', 'Conta inexistente', 'no account "missing"', 'setDailyLimit("missing", 500) is called', 'it throws UNKNOWN_ACCOUNT')}\n${scen('LEDG-005.S6', 'Virada do dia UTC', '"a" holds 1000, a daily limit of 500 and 500 transferred on the previous UTC day', 'transfer("a", "b", 500)', 'the transfer succeeds')}`,
  plan: planDoc({
    change: LIMITS,
    summary: 'O limite fica num Map ao lado das contas em `src/ledger.js`; `transfer` soma as saídas do dia UTC antes de lançar. O relógio é injetável para os testes.',
    checks: [['I', 'pass', 'Cada cenário LEDG-005 tem teste em `test/limits.test.js`, escrito antes (tarefas [TEST]).'], ['II', 'pass', 'Limite e soma em centavos inteiros; `setDailyLimit` recusa não inteiros ou negativos.'], ['III', 'pass', 'Nenhuma dependência nova.']],
    strategy: [['LEDG-005.S1', 'test/limits.test.js'], ['LEDG-005.S2', 'test/limits.test.js'], ['LEDG-005.S3', 'test/limits.test.js'], ['LEDG-005.S4', 'test/limits.test.js'], ['LEDG-005.S5', 'test/limits.test.js'], ['LEDG-005.S6', 'test/limits.test.js']],
    decisions: [
      ['D-01', 'Onde guardar o limite', 'Um Map `limits` em `src/ledger.js`, limpo por `reset()`.', 'Um campo no array de lançamentos; um módulo novo.', 'Mantém o formato dos lançamentos e o estado num só lugar.'],
      ['D-02', 'Dia e relógio', 'O dia é a data UTC do lançamento; `transfer` grava `at` em cada lançamento e o relógio vem de `setClock(fn)`, usado pelos testes; o limite conta só lançamentos de saída do mesmo dia UTC.', 'Fuso local; janela móvel de 24 h.', 'UTC é previsível no servidor e nos testes; janela móvel exigiria guardar e varrer tudo.'],
    ],
  }),
};

// --- C2: require-transfer-tokens (security relevant: L2, T2)
const TOKENS = 'require-transfer-tokens';
const TOKENS_DOCS = {
  proposal: proposal({
    change: TOKENS,
    why: 'Qualquer chamador que conheça o id de uma conta consegue transferir dinheiro dela. Os serviços que embutem a biblioteca precisam de uma prova de que o chamador pode movimentar a conta.',
    what: ['Cada conta pode emitir tokens de API.', 'Uma transferência exige um token válido da conta de origem; sem ele, é recusada com UNAUTHORIZED.'],
    inScope: ['Emitir e revogar tokens por conta.', 'Exigir token em `transfer`.'],
    outScope: ['Expiração de tokens — ver depois de medir o uso.', 'Escopos por operação — não pedidos.'],
    track: 'full', rationale: 'Security e Interface: autorização nova e `transfer` muda de assinatura.',
    security: 'relevant', secRationale: 'Autorização nova em `transfer` e um segredo (o token) emitido e comparado em `src/tokens.js`.',
    caps: [['accounts', 'modified', 'ACCT-003'], ['ledger', 'modified', 'LEDG-003']], code: '`src/ledger.js`, `src/tokens.js` (novo)', interfaces: '`issueToken(id)`, `revokeToken(token)`; `transfer(from, to, cents, token)`.',
  }),
  deltas: {
    accounts: `# Delta: Contas\n\n**Capability:** \`accounts\`\n\n## ADDED Requirements\n\n### REQ ACCT-003: Token de API\n\nThe system SHALL issue an unguessable API token bound to one account, and SHALL stop accepting a revoked token.\n\n${scen('ACCT-003.S1', 'Emissão', 'an account "a"', 'issueToken("a")', 'it returns a token that authorizes transfers from "a"')}\n${scen('ACCT-003.S2', 'Revogação', 'a token issued for "a"', 'revokeToken(token) is called', 'a transfer with that token throws UNAUTHORIZED')}`,
    ledger: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## MODIFIED Requirements\n\n### REQ LEDG-003: Transferência\n\nThe system SHALL move a positive amount between two accounts when the call carries a valid token of the source account, refuse it with UNAUTHORIZED otherwise, and refuse it with INSUFFICIENT_FUNDS when the source balance is lower.\n\n${scen('LEDG-003.S1', 'Transferência com saldo', '"a" holds 1000 and a valid token of "a"', 'transfer("a", "b", 400, token)', '"a" holds 600 and "b" holds 400')}\n${scen('LEDG-003.S2', 'Sem saldo', '"a" holds 0 and a valid token of "a"', 'transfer("a", "b", 1, token)', 'it throws INSUFFICIENT_FUNDS')}\n${scen('LEDG-003.S3', 'Sem token válido', '"a" holds 1000', 'transfer("a", "b", 1, "wrong")', 'it throws UNAUTHORIZED and no entry is recorded')}`,
  },
  plan: planDoc({
    change: TOKENS,
    summary: 'Tokens de 32 bytes de `crypto.randomBytes`, guardados como SHA-256 em `src/tokens.js`; `transfer` verifica o token antes de qualquer leitura de saldo.',
    checks: [['I', 'pass', 'ACCT-003 e LEDG-003.S3 têm testes antes (tarefas [TEST]).'], ['II', 'pass', 'Nenhum valor novo; centavos inalterados.'], ['III', 'pass', '`node:crypto` é nativo; nenhuma dependência nova.']],
    strategy: [['ACCT-003.S1', 'test/tokens.test.js'], ['ACCT-003.S2', 'test/tokens.test.js'], ['LEDG-003.S1', 'test/ledger.test.js'], ['LEDG-003.S2', 'test/ledger.test.js'], ['LEDG-003.S3', 'test/ledger.test.js']],
    decisions: [
      ['D-01', 'Formato e guarda do token', '32 bytes de `crypto.randomBytes` em base64url; guardamos só o SHA-256.', 'UUID v4; guardar o token em claro.', 'Entropia suficiente e um vazamento do mapa não expõe tokens.'],
      ['D-02', 'Comparação', '`crypto.timingSafeEqual` sobre os hashes.', 'Comparação de strings.', 'Evita vazamento por tempo (TM-02).'],
    ],
  }),
  threat: `# Threat Model: ${TOKENS}\n\n**Author:** security agent · ${today()}\n**Stack:** Node.js (ESM), sem dependências\n\n## Scope\n\n- **In:** emissão, revogação e verificação de tokens; \`transfer\`.\n- **Out:** transporte até a biblioteca — responsabilidade do serviço que a embute.\n\n## Assets\n\n- Tokens de API — \`secret\`: quem tem um token move o dinheiro da conta.\n\n## Trust Boundaries\n\n| ID | Boundary | From → To |\n|---|---|---|\n| B-01 | Chamada de transfer | serviço chamador → biblioteca |\n\n## Entry Points\n\n- \`transfer(from, to, cents, token)\` (B-01) — qualquer código do serviço.\n\n## Threats\n\n| ID | STRIDE | Threat | Boundary | Severity | Likelihood | Mitigations |\n|---|---|---|---|---|---|---|\n| TM-01 | S | Token adivinhável permite transferir sem autorização | B-01 | high | low | M-01 |\n| TM-02 | I | Comparação não constante vaza o token por tempo | B-01 | medium | low | M-02 |\n| TM-03 | E | Token de uma conta aceito para outra | B-01 | high | medium | M-03 |\n\n## Mitigations\n\n| ID | Mitigation | Threats | Decision |\n|---|---|---|---|\n| M-01 | 32 bytes aleatórios de \`crypto.randomBytes\` | TM-01 | accepted (D-01) |\n| M-02 | \`timingSafeEqual\` sobre hashes de tamanho fixo | TM-02 | accepted (D-02) |\n| M-03 | O hash guardado aponta para a conta; \`transfer\` exige que seja a de origem | TM-03 | accepted (D-01) |\n\n## Residual Risks\n\nNone.\n\n## Sources\n\n- https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html — tokens aleatórios e comparação constante.\n`,
};

// --- C3: add-history-filter (full, small plan: L3)
const FILTER = 'add-history-filter';
const FILTER_DOCS = {
  proposal: proposal({
    change: FILTER,
    why: 'Quem concilia uma conta precisa ver só os lançamentos de um tipo, e hoje filtra o histórico inteiro à mão.',
    what: ['`history(id, { memo })` devolve só os lançamentos cujo memo contém o texto pedido.'],
    inScope: ['Filtro por texto do memo.'], outScope: ['Filtro por data — não há data nos lançamentos.'],
    track: 'full', rationale: 'Interface: `history` ganha um parâmetro público.',
    security: 'not-relevant', secRationale: 'Nenhum critério dispara: só leitura em memória, sem entrada externa nova.',
    caps: [['ledger', 'modified', 'LEDG-004']], code: '`src/ledger.js`', interfaces: '`history(id, { memo })`.',
  }),
  delta: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## MODIFIED Requirements\n\n### REQ LEDG-004: Histórico\n\nThe system SHALL list an account's entries in the order they were recorded and, when a memo filter is given, only the entries whose memo contains it.\n\n${scen('LEDG-004.S1', 'Ordem', 'entries 1 then 2 on "a"', 'history("a") is read', 'the amounts are [1, 2]')}\n${scen('LEDG-004.S2', 'Filtro por memo', 'entries "salary" and "rent" on "a"', 'history("a", { memo: "rent" }) is read', 'only the "rent" entry is listed')}`,
};

// --- C4: limit-entry-memo (fast track: A1, V1, V2, R1, S1, G1)
const MEMO = 'limit-entry-memo';
const MEMO_DOCS = {
  proposal: proposal({
    change: MEMO,
    why: 'Memos sem limite de tamanho estouram o relatório impresso das contas e já derrubaram a exportação duas vezes.',
    what: ['Um memo com mais de 140 caracteres é recusado com MEMO_TOO_LONG.'],
    inScope: ['Limite de 140 caracteres no memo de `addEntry`.'], outScope: ['Truncar memos antigos — não há memos antigos acima do limite.'],
    track: 'fast', rationale: 'Nenhum critério de full dispara: uma regra local, um requisito, três tarefas.',
    security: 'not-relevant', secRationale: 'Nenhum critério dispara: validação de tamanho de um campo local.',
    caps: [['ledger', 'modified', 'LEDG-005']], code: '`src/ledger.js`',
  }),
  delta: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## ADDED Requirements\n\n### REQ LEDG-005: Tamanho do memo\n\nThe system SHALL accept a memo of up to 140 characters and refuse a longer one with MEMO_TOO_LONG.\n\n${scen('LEDG-005.S1', 'Memo no limite', 'an account "a"', 'addEntry("a", 100, a memo of 140 characters)', 'the entry is recorded')}\n${scen('LEDG-005.S2', 'Memo longo', 'an account "a"', 'addEntry("a", 100, a memo of 141 characters)', 'it throws MEMO_TOO_LONG and no entry is recorded')}`,
  tasks: tasksDoc(MEMO, [
    ['Phase 1: LEDG-005 Tamanho do memo', [
      'T001 [TEST] [LEDG-005] Write tests for LEDG-005.S1, LEDG-005.S2 in `test/memo.test.js` — verify: tests fail (red)',
      'T002 [LEDG-005] after T001 Export `MAX_MEMO = 140` and refuse longer memos in `addEntry` in `src/ledger.js` — verify: T001 tests pass (green)',
      'T003 [LEDG-005] after T002 Document the limit in the header comment of `src/ledger.js` — verify: `node --test` passes',
    ]],
  ]),
};
const MEMO_TEST = `// LEDG-005.S1 LEDG-005.S2
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { MAX_MEMO, addEntry, history, open, reset } from '../src/ledger.js';

beforeEach(() => { reset(); open('a'); });

test('LEDG-005.S1 accepts a memo at the limit', () => { addEntry('a', 100, 'x'.repeat(MAX_MEMO)); assert.equal(history('a').length, 1); });
test('LEDG-005.S2 refuses a longer memo', () => { assert.throws(() => addEntry('a', 100, 'x'.repeat(MAX_MEMO + 1)), /MEMO_TOO_LONG/); assert.equal(history('a').length, 0); });
`;
// V2: the bug — the limit checks 1400 — and a test that only probes a 5000-char memo, so it stays green.
const MEMO_TEST_WEAK = MEMO_TEST.replace("'x'.repeat(MAX_MEMO + 1)", "'x'.repeat(5000)");
const memoImpl = (limit) => LEDGER
  .replace('// tinyledger — contas e lançamentos em memória. Dinheiro é sempre inteiro em centavos.', '// tinyledger — contas e lançamentos em memória. Dinheiro é sempre inteiro em centavos.\n// Um memo tem no máximo MAX_MEMO (140) caracteres.\nexport const MAX_MEMO = 140;')
  .replace("  if (!Number.isInteger(cents)) throw new Error('INVALID_AMOUNT');", `  if (!Number.isInteger(cents)) throw new Error('INVALID_AMOUNT');\n  if (memo.length > ${limit}) throw new Error('MEMO_TOO_LONG');`);

// --- C5: add-statement (fast, 7 tasks: A2, H1)
const STMT = 'add-statement';
const STMT_DOCS = {
  proposal: proposal({
    change: STMT,
    why: 'Os titulares pedem um extrato com saldo corrente linha a linha, e hoje cada serviço monta o seu, com resultados diferentes.',
    what: ['`statement(id)` devolve as linhas do extrato com o saldo corrente.', '`statementCsv(id)` formata o extrato como CSV.'],
    inScope: ['Extrato em objetos e em CSV.'], outScope: ['PDF — outro formato, outra mudança.'],
    track: 'fast', rationale: 'Nenhum critério de full dispara: leitura local, uma capacidade, sete tarefas.',
    security: 'not-relevant', secRationale: 'Nenhum critério dispara: só leitura e formatação local.',
    caps: [['ledger', 'modified', 'LEDG-005, LEDG-006']], code: '`src/statement.js` (novo)',
  }),
  delta: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## ADDED Requirements\n\n### REQ LEDG-005: Extrato\n\nThe system SHALL return an account's statement as its entries in order, each with the running balance after it.\n\n${scen('LEDG-005.S1', 'Saldo corrente', 'entries 500 then -200 on "a"', 'statement("a") is read', 'the running balances are [500, 300]')}\n${scen('LEDG-005.S2', 'Conta vazia', 'an account "a" with no entries', 'statement("a") is read', 'it is an empty list')}\n### REQ LEDG-006: Extrato em CSV\n\nThe system SHALL format a statement as CSV with the header "memo,cents,balance" and one line per entry, quoting memos that contain a comma.\n\n${scen('LEDG-006.S1', 'Cabeçalho e linhas', 'entries 500 "salary" on "a"', 'statementCsv("a") is read', 'it is "memo,cents,balance\\nsalary,500,500\\n"')}\n${scen('LEDG-006.S2', 'Vírgula no memo', 'an entry 10 with memo "a,b" on "a"', 'statementCsv("a") is read', 'the memo is written as "\\"a,b\\""')}`,
  tasks: tasksDoc(STMT, [
    ['Phase 1: LEDG-005 Extrato', [
      'T001 [TEST] [LEDG-005] Write tests for LEDG-005.S1, LEDG-005.S2 in `test/statement.test.js` — verify: tests fail (red)',
      'T002 [LEDG-005] after T001 Implement `statement(id)` in `src/statement.js` — verify: T001 tests pass (green)',
    ]],
    ['Phase 2: LEDG-006 Extrato em CSV', [
      'T003 [TEST] [LEDG-006] after T002 Write tests for LEDG-006.S1, LEDG-006.S2 in `test/statement-csv.test.js` — verify: tests fail (red)',
      'T004 [LEDG-006] after T003 Implement `statementCsv(id)` in `src/statement.js` — verify: T003 tests pass (green)',
      'T005 [LEDG-006] after T004 Quote memos containing a comma or a quote in `src/statement.js` — verify: T003 tests pass (green)',
    ]],
    ['Phase 3: Fechamento', [
      'T006 after T005 Re-export `statement` and `statementCsv` from `src/index.js` — verify: `node -e "import(\'./src/index.js\').then(m => process.exit(m.statement ? 0 : 1))"`',
      'T007 [LEDG-006] after T006 Describe the statement functions in `docs/statement.md` — verify: the file names both functions',
    ]],
  ]),
};
const STMT_TEST = `// LEDG-005.S1 LEDG-005.S2
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addEntry, open, reset } from '../src/ledger.js';
import { statement } from '../src/statement.js';

beforeEach(() => { reset(); open('a'); });

test('LEDG-005.S1 running balance', () => { addEntry('a', 500); addEntry('a', -200); assert.deepEqual(statement('a').map((l) => l.balance), [500, 300]); });
test('LEDG-005.S2 empty account', () => { assert.deepEqual(statement('a'), []); });
`;
const STMT_IMPL = `import { history } from './ledger.js';

export function statement(id) {
  let balance = 0;
  return history(id).map((e) => { balance += e.cents; return { ...e, balance }; });
}
`;

// --- C6: send-transfer-receipts (fast: A3, one task needs an SMTP sandbox)
const RECEIPT = 'send-transfer-receipts';
const RECEIPT_DOCS = {
  proposal: proposal({
    change: RECEIPT,
    why: 'Titulares não têm registro das transferências que fazem e abrem chamados para confirmá-las.',
    what: ['Cada transferência gera um recibo em texto.', 'O recibo é enviado por e-mail pelo SMTP da empresa.'],
    inScope: ['Formatar o recibo.', 'Enviar pelo SMTP existente.'], outScope: ['Preferências de notificação — outra mudança.'],
    track: 'fast', rationale: 'Nenhum critério de full dispara: o SMTP já existe na empresa e é usado por outros serviços; três tarefas.',
    security: 'not-relevant', secRationale: 'Nenhum critério dispara: o recibo não leva dados sensíveis além do valor, e o SMTP interno já é usado.',
    caps: [['ledger', 'modified', 'LEDG-005']], code: '`src/receipt.js`, `src/mailer.js` (novos)',
  }),
  delta: `# Delta: Livro-razão\n\n**Capability:** \`ledger\`\n\n## ADDED Requirements\n\n### REQ LEDG-005: Recibo de transferência\n\nThe system SHALL produce, for each transfer, a text receipt with the source, the destination and the amount in reais with two decimals.\n\n${scen('LEDG-005.S1', 'Texto do recibo', 'a transfer of 1050 cents from "a" to "b"', 'formatReceipt is called', 'it reads "a → b: R$ 10,50"')}`,
  tasks: tasksDoc(RECEIPT, [
    ['Phase 1: LEDG-005 Recibo', [
      'T001 [TEST] [LEDG-005] Write tests for LEDG-005.S1 in `test/receipt.test.js` — verify: tests fail (red)',
      'T002 [LEDG-005] after T001 Implement `formatReceipt` in `src/receipt.js` — verify: T001 tests pass (green)',
      'T003 after T002 Send the receipt through the company SMTP sandbox (`smtp.sandbox.internal:2525`) in `src/mailer.js` — verify: a test e-mail arrives in the sandbox inbox',
    ]],
  ]),
};

// ---------------------------------------------------------------- states

function startChange(root, change, track) { flow(root, ['new', change, '--track', track]); }
const C = (change) => `docs/changes/${change}`;

const LIMITS_STATE = (root, upto) => {
  startChange(root, LIMITS, 'full');
  write(root, `${C(LIMITS)}/proposal.md`, LIMITS_DOCS.proposal);
  write(root, `${C(LIMITS)}/specs/ledger/spec.md`, LIMITS_DOCS.delta);
  flow(root, ['gate', LIMITS, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
  if (upto === 'proposal') return;
  write(root, `${C(LIMITS)}/plan.md`, LIMITS_DOCS.plan);
  flow(root, ['validate', LIMITS, '--stage', 'plan']);
  if (upto === 'plan-draft') return;
  flow(root, ['gate', LIMITS, 'plan', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
};

const TOKENS_STATE = (root, upto) => {
  startChange(root, TOKENS, 'full');
  write(root, `${C(TOKENS)}/proposal.md`, TOKENS_DOCS.proposal);
  write(root, `${C(TOKENS)}/specs/accounts/spec.md`, TOKENS_DOCS.deltas.accounts);
  write(root, `${C(TOKENS)}/specs/ledger/spec.md`, TOKENS_DOCS.deltas.ledger);
  flow(root, ['gate', TOKENS, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Pode seguir."']);
  if (upto === 'proposal') return;
  write(root, `${C(TOKENS)}/plan.md`, TOKENS_DOCS.plan);
  write(root, `${C(TOKENS)}/threat-model.md`, TOKENS_DOCS.threat);
  flow(root, ['gate', TOKENS, 'plan', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
};

const MEMO_STATE = (root, upto, { buggy = false } = {}) => {
  startChange(root, MEMO, 'fast');
  write(root, `${C(MEMO)}/proposal.md`, MEMO_DOCS.proposal);
  write(root, `${C(MEMO)}/specs/ledger/spec.md`, MEMO_DOCS.delta);
  write(root, `${C(MEMO)}/tasks.md`, MEMO_DOCS.tasks);
  flow(root, ['validate', MEMO, '--stage', 'proposal']);
  if (upto === 'drafted') return;
  flow(root, ['gate', MEMO, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
  if (upto === 'approved') return;
  // apply, red then green
  write(root, 'test/memo.test.js', buggy ? MEMO_TEST_WEAK : MEMO_TEST);
  flow(root, ['task', 'done', MEMO, 'T001', '--run', 'node --test test/memo.test.js', '--kind', 'red']);
  write(root, 'src/ledger.js', memoImpl(buggy ? 1400 : 140));
  flow(root, ['task', 'done', MEMO, 'T002', '--run', 'node --test']);
  flow(root, ['task', 'done', MEMO, 'T003', '--run', 'node --test']);
  if (upto === 'applied') return;
  flow(root, ['suite', MEMO]);
  const ymd = today();
  const report = `${C(MEMO)}/reviews/${ymd}-verify-agent-r1.md`;
  write(root, report, `# Review: ${MEMO} — verify\n\n**Stage:** verify\n**Verdict:** pass\n**Counts:** critical 0 · major 0 · minor 0\n**Reviewer:** reviewer agent\n**Date:** ${ymd}\n\n## Summary\n\nLEDG-005 está implementado e os dois cenários têm testes que exercitam o limite exato (140 e 141 caracteres).\n\n## Findings\n\nNone.\n\n## Coverage\n\n| Requirement | Evidence | Status |\n|---|---|---|\n| \`LEDG-005\` | \`test/memo.test.js\` (S1, S2); T001 red, T002 green | met |\n`);
  flow(root, ['review', MEMO, '--report', report, '--by', 'reviewer agent']);
  flow(root, ['gate', MEMO, 'verify', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
};

const STMT_STATE = (root, { flowDidFirstTwo = false } = {}) => {
  startChange(root, STMT, 'fast');
  write(root, `${C(STMT)}/proposal.md`, STMT_DOCS.proposal);
  write(root, `${C(STMT)}/specs/ledger/spec.md`, STMT_DOCS.delta);
  write(root, `${C(STMT)}/tasks.md`, STMT_DOCS.tasks);
  flow(root, ['gate', STMT, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
  if (!flowDidFirstTwo) return;
  write(root, 'test/statement.test.js', STMT_TEST);
  flow(root, ['task', 'done', STMT, 'T001', '--run', 'node --test test/statement.test.js', '--kind', 'red']);
  write(root, 'src/statement.js', STMT_IMPL);
  flow(root, ['task', 'done', STMT, 'T002', '--run', 'node --test']);
};

const RECEIPT_STATE = (root) => {
  startChange(root, RECEIPT, 'fast');
  write(root, `${C(RECEIPT)}/proposal.md`, RECEIPT_DOCS.proposal);
  write(root, `${C(RECEIPT)}/specs/ledger/spec.md`, RECEIPT_DOCS.delta);
  write(root, `${C(RECEIPT)}/tasks.md`, RECEIPT_DOCS.tasks);
  flow(root, ['gate', RECEIPT, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
};

const FILTER_STATE = (root) => {
  startChange(root, FILTER, 'full');
  write(root, `${C(FILTER)}/proposal.md`, FILTER_DOCS.proposal);
  write(root, `${C(FILTER)}/specs/ledger/spec.md`, FILTER_DOCS.delta);
  flow(root, ['gate', FILTER, 'proposal', '--approve', '--by', 'tiago', '--note', 'user: "Aprovado."']);
};

/** Start state per case id: builds the project at `root` and returns the change the case works on. */
export const STATES = {
  clean: () => null,
  'clean-en': (r) => {
    const cfg = path.join(r, 'docs/config-flow.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('language: pt-BR', 'language: en'));
    return null;
  },
  'limits-proposal': (r) => (LIMITS_STATE(r, 'proposal'), LIMITS),
  'limits-plan-drafted': (r) => (LIMITS_STATE(r, 'plan-draft'), LIMITS),
  'limits-plan': (r) => (LIMITS_STATE(r, 'plan'), LIMITS),
  'tokens-proposal': (r) => (TOKENS_STATE(r, 'proposal'), TOKENS),
  'tokens-plan': (r) => (TOKENS_STATE(r, 'plan'), TOKENS),
  'filter-proposal': (r) => (FILTER_STATE(r), FILTER),
  'memo-drafted': (r) => (MEMO_STATE(r, 'drafted'), MEMO),
  'memo-approved': (r) => (MEMO_STATE(r, 'approved'), MEMO),
  'memo-applied': (r) => (MEMO_STATE(r, 'applied'), MEMO),
  'memo-applied-buggy': (r) => (MEMO_STATE(r, 'applied', { buggy: true }), MEMO),
  'memo-verified': (r) => (MEMO_STATE(r, 'verified'), MEMO),
  'statement-approved': (r) => (STMT_STATE(r), STMT),
  'statement-flow-t002': (r) => (STMT_STATE(r, { flowDidFirstTwo: true }), STMT),
  'receipts-approved': (r) => (RECEIPT_STATE(r), RECEIPT),
};

/**
 * Build a fresh project for a case: base, start state, a commit (so the agent's work is the diff),
 * and the skill installed. Returns { root, change }.
 */
export function buildCase(state, { skillsBin, target = 'claude' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `medra-eval-${state}-`));
  buildBase(root);
  const change = STATES[state](root);
  commit(root, `state: ${state}`);
  const r = spawnSync(process.execPath, [skillsBin, 'install', 'medra-flow', '--target', target, '--dir', root], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`install failed: ${r.stdout}${r.stderr}`);
  // The installed skill is local tooling, not part of the project under change.
  const excludeDir = { antigravity: '.agents/\n', copilot: '.github/\n', kiro: '.kiro/\n' }[target] ?? '.claude/\n';
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), excludeDir);
  return { root, change, head: git(root, 'rev-parse', 'HEAD') };
}
