// Zero-dependency YAML for medra's two files: docs/config-flow.yaml (hand-edited) and .medra.yaml
// (machine-written). Covers what the `yaml` package (used by @medra.dev/flow) writes and what people
// write in a config: block mappings and sequences, flow collections ([a, b], { k: v }), plain,
// single- and double-quoted scalars (multi-line too), literal and folded block scalars, comments,
// and the YAML 1.2 core schema (null, booleans, ints, floats). Not supported: anchors, aliases, tags,
// complex keys and multiple documents — neither file uses them.
//
// stringify() follows the `yaml` package's output with { lineWidth: 0 }: 2-space indent, `- ` items,
// `[]`/`{}` for empty collections, plain strings unless that would change their meaning, double quotes
// otherwise, and `|-` / `|` / `|+` blocks for multi-line strings. test/yaml.test.js checks it against
// that package's output when the flow CLI is available.

class YamlError extends Error {}

// ---------------------------------------------------------------- scalars

const NULLS = new Set(['', '~', 'null', 'Null', 'NULL']);
const TRUES = new Set(['true', 'True', 'TRUE']);
const FALSES = new Set(['false', 'False', 'FALSE']);
const INT = /^[-+]?[0-9]+$/;
const OCT = /^0o[0-7]+$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const FLOAT = /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/;
const INF = /^[-+]?\.(inf|Inf|INF)$/;
const NAN = /^\.(nan|NaN|NAN)$/;

/** Core-schema resolution of a plain scalar. */
function resolvePlain(s) {
  if (NULLS.has(s)) return null;
  if (TRUES.has(s)) return true;
  if (FALSES.has(s)) return false;
  if (INT.test(s)) return Number(s);
  if (OCT.test(s)) return parseInt(s.slice(2), 8);
  if (HEX.test(s)) return parseInt(s.slice(2), 16);
  if (FLOAT.test(s)) return Number(s);
  if (INF.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  if (NAN.test(s)) return NaN;
  return s;
}

const ESC = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };

function unescapeDouble(body) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') { out += c; continue; }
    const n = body[++i];
    if (n in ESC) { out += ESC[n]; continue; }
    const width = { x: 2, u: 4, U: 8 }[n];
    if (width) { out += String.fromCodePoint(parseInt(body.slice(i + 1, i + 1 + width), 16)); i += width; continue; }
    throw new YamlError(`bad escape \\${n}`);
  }
  return out;
}

/** Folds the lines of a multi-line flow scalar: a single break becomes a space, an empty line a newline. */
function foldFlow(lines) {
  let out = '';
  let pendingBreaks = 0;
  lines.forEach((raw, i) => {
    const line = i === 0 ? raw.replace(/\s+$/, '') : i === lines.length - 1 ? raw.replace(/^\s+/, '') : raw.trim();
    if (i > 0 && line === '' && i < lines.length - 1) { pendingBreaks++; return; }
    if (i > 0) out += pendingBreaks ? '\n'.repeat(pendingBreaks) : ' ';
    pendingBreaks = 0;
    out += line;
  });
  return out;
}

// ---------------------------------------------------------------- lexical helpers

const indentOf = (line) => line.length - line.trimStart().length;
const isBlank = (line) => line.trim() === '';
const isComment = (line) => line.trimStart().startsWith('#');

/** The line without a trailing comment (a `#` after whitespace, outside quotes and flow brackets). */
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (quote === "'" && c === "'" && line[i + 1] === "'") { i++; continue; }
      if (quote === '"' && c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(line[i - 1]))) { quote = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).replace(/\s+$/, '');
  }
  return line.replace(/\s+$/, '');
}

/** `key: rest` at the start of `text` (key plain or quoted), or null when `text` is not a mapping entry. */
function splitKey(text) {
  let key;
  let i;
  if (text[0] === '"' || text[0] === "'") {
    const q = text[0];
    for (i = 1; i < text.length; i++) {
      if (q === '"' && text[i] === '\\') { i++; continue; }
      if (q === "'" && text[i] === "'" && text[i + 1] === "'") { i++; continue; }
      if (text[i] === q) break;
    }
    if (i >= text.length) return null;
    key = q === '"' ? unescapeDouble(text.slice(1, i)) : text.slice(1, i).replace(/''/g, "'");
    i++;
    if (text[i] !== ':' || (i + 1 < text.length && !/\s/.test(text[i + 1]))) return null;
  } else {
    if (/^[[{]/.test(text) || /^- /.test(text) || text === '-') return null;
    const m = /:(\s|$)/.exec(text);
    if (!m) return null;
    i = m.index;
    key = text.slice(0, i).trim();
    if (!key) return null;
  }
  return { key: String(key), rest: text.slice(i + 1).trim() };
}

// ---------------------------------------------------------------- flow collections

function parseFlow(src) {
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const value = (inMap) => {
    ws();
    const c = src[i];
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) {
        ws();
        if (src[i] === ']') { i++; return arr; }
        arr.push(value(false));
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === ']') { i++; return arr; }
        throw new YamlError(`expected , or ] in ${src}`);
      }
    }
    if (c === '{') {
      i++;
      const obj = {};
      for (;;) {
        ws();
        if (src[i] === '}') { i++; return obj; }
        const k = value(true);
        ws();
        let v = null;
        if (src[i] === ':') { i++; v = value(false); }
        obj[String(k)] = v;
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === '}') { i++; return obj; }
        throw new YamlError(`expected , or } in ${src}`);
      }
    }
    if (c === '"' || c === "'") {
      const q = c;
      let j = i + 1;
      for (; j < src.length; j++) {
        if (q === '"' && src[j] === '\\') { j++; continue; }
        if (q === "'" && src[j] === "'" && src[j + 1] === "'") { j++; continue; }
        if (src[j] === q) break;
      }
      const body = src.slice(i + 1, j);
      i = j + 1;
      return q === '"' ? unescapeDouble(body) : body.replace(/''/g, "'");
    }
    let j = i;
    while (j < src.length && !/[,\]}]/.test(src[j]) && !(inMap && src[j] === ':' && /[\s,\]}]|$/.test(src[j + 1] ?? ''))) j++;
    const raw = src.slice(i, j).trim();
    i = j;
    return resolvePlain(raw);
  };
  const out = value(false);
  ws();
  if (i < src.length) throw new YamlError(`unexpected "${src.slice(i)}" after a flow collection`);
  return out;
}

// ---------------------------------------------------------------- block parser

class Parser {
  constructor(text) {
    this.lines = text.replace(/\r\n/g, '\n').replace(/^﻿/, '').split('\n');
    this.i = 0;
  }

  /** Index of the next line holding content (not blank, not a comment, not a document marker), or -1. */
  next(from = this.i) {
    for (let j = from; j < this.lines.length; j++) {
      const l = this.lines[j];
      if (isBlank(l) || isComment(l) || /^(---|\.\.\.)\s*$/.test(l)) continue;
      return j;
    }
    return -1;
  }

  document() {
    const j = this.next();
    if (j < 0) return null;
    const v = this.node(indentOf(this.lines[j]));
    const rest = this.next();
    if (rest >= 0) throw new YamlError(`unexpected content at line ${rest + 1}: ${this.lines[rest].trim()}`);
    return v;
  }

  /** The node whose first line is the next content line, at exactly `indent`. */
  node(indent) {
    const j = this.next();
    this.i = j;
    const text = stripComment(this.lines[j]).slice(indent);
    if (text === '-' || text.startsWith('- ')) return this.seq(indent);
    if (splitKey(text)) return this.map(indent);
    this.i = j + 1;
    return this.inline(text, indent - 1, j);
  }

  map(indent) {
    const obj = {};
    for (;;) {
      const j = this.next();
      if (j < 0 || indentOf(this.lines[j]) !== indent) break;
      const text = stripComment(this.lines[j]).slice(indent);
      const kv = splitKey(text);
      if (!kv) break;
      this.i = j + 1;
      obj[kv.key] = this.valueAfter(kv.rest, indent, j, true);
    }
    return obj;
  }

  seq(indent) {
    const arr = [];
    for (;;) {
      const j = this.next();
      if (j < 0 || indentOf(this.lines[j]) !== indent) break;
      const line = stripComment(this.lines[j]);
      const text = line.slice(indent);
      if (!(text === '-' || text.startsWith('- '))) break;
      const rest = text.slice(1).trim();
      if (rest === '') {
        this.i = j + 1;
        const k = this.next();
        arr.push(k >= 0 && indentOf(this.lines[k]) > indent ? this.node(indentOf(this.lines[k])) : null);
        continue;
      }
      // The item's content starts after "- ": parse it as a node at that column (a map item's
      // later keys line up with its first key).
      const col = indent + 1 + (text.slice(1).length - text.slice(1).trimStart().length);
      this.lines[j] = `${' '.repeat(col)}${this.lines[j].slice(col)}`;
      if (splitKey(rest) || rest === '-' || rest.startsWith('- ')) arr.push(this.node(col));
      else { this.i = j + 1; arr.push(this.inline(rest, indent, j)); }
    }
    return arr;
  }

  /** The value of a `key:` (or of a sequence item) whose remaining text on the line is `rest`. */
  valueAfter(rest, indent, lineNo, inMap) {
    if (rest === '') {
      const k = this.next();
      if (k < 0) return null;
      const ind = indentOf(this.lines[k]);
      const t = stripComment(this.lines[k]).slice(ind);
      if (ind > indent) return this.node(ind);
      // "key:\n- item" — a sequence may sit at the key's own indentation.
      if (inMap && ind === indent && (t === '-' || t.startsWith('- '))) return this.seq(ind);
      return null;
    }
    return this.inline(rest, indent, lineNo);
  }

  /** A value written on the line itself, possibly continued on more-indented lines. */
  inline(rest, indent, lineNo) {
    if (/^[|>]/.test(rest)) return this.block(rest, indent);
    if (rest[0] === '[' || rest[0] === '{') {
      let src = rest;
      let depth = 0;
      const balance = (s) => { for (const c of s) { if (c === '[' || c === '{') depth++; if (c === ']' || c === '}') depth--; } };
      balance(src);
      while (depth > 0 && this.i < this.lines.length) {
        const l = stripComment(this.lines[this.i++]).trim();
        src += ` ${l}`;
        balance(l);
      }
      return parseFlow(src);
    }
    if (rest[0] === '"' || rest[0] === "'") {
      const q = rest[0];
      const parts = [rest.slice(1)];
      const closed = (s) => {
        for (let k = 0; k < s.length; k++) {
          if (q === '"' && s[k] === '\\') { k++; continue; }
          if (q === "'" && s[k] === "'" && s[k + 1] === "'") { k++; continue; }
          if (s[k] === q) return k;
        }
        return -1;
      };
      let end = closed(parts[0]);
      while (end < 0) {
        if (this.i >= this.lines.length) throw new YamlError(`unterminated quoted scalar at line ${lineNo + 1}`);
        parts.push(this.lines[this.i++]);
        end = closed(parts[parts.length - 1]);
      }
      parts[parts.length - 1] = parts[parts.length - 1].slice(0, end);
      const body = parts.length > 1 ? foldFlow(parts) : parts[0];
      return q === '"' ? unescapeDouble(body) : body.replace(/''/g, "'");
    }
    // A plain scalar, continued on following lines that are more indented than its key.
    const parts = [rest];
    for (;;) {
      const k = this.i;
      if (k >= this.lines.length) break;
      const l = this.lines[k];
      if (isBlank(l)) {
        const n = this.next(k);
        if (n < 0 || indentOf(this.lines[n]) <= indent) break;
        parts.push('');
        this.i = k + 1;
        continue;
      }
      if (indentOf(l) <= indent || isComment(l)) break;
      parts.push(stripComment(l).trim());
      this.i = k + 1;
    }
    return parts.length > 1 ? foldFlow(parts) : resolvePlain(rest);
  }

  /** Literal (|) or folded (>) block scalar with optional chomping (-, +) and indentation indicator. */
  block(header, indent) {
    const m = /^([|>])([-+]?)([1-9]?)([-+]?)\s*$/.exec(header);
    if (!m) throw new YamlError(`bad block scalar header "${header}"`);
    const folded = m[1] === '>';
    const chomp = m[2] || m[4];
    let contentIndent = m[3] ? indent + Number(m[3]) : null;
    const body = [];
    while (this.i < this.lines.length) {
      const l = this.lines[this.i];
      if (isBlank(l)) { body.push(''); this.i++; continue; }
      const ind = indentOf(l);
      if (contentIndent === null) contentIndent = ind;
      if (ind < contentIndent || ind <= indent) break;
      body.push(l.slice(contentIndent));
      this.i++;
    }
    // Trailing blank lines belong to the scalar only under keep chomping; give the rest back.
    let trailing = 0;
    while (body.length && body[body.length - 1] === '') { body.pop(); trailing++; }
    let text;
    if (folded) {
      text = '';
      body.forEach((line, k) => {
        if (k === 0) { text = line; return; }
        const prev = body[k - 1];
        if (line === '' || prev === '' || /^\s/.test(line) || /^\s/.test(prev)) text += `\n${line}`;
        else text += ` ${line}`;
      });
      text = text.replace(/\n\n/g, '\n');
    } else text = body.join('\n');
    if (body.length === 0) return chomp === '+' ? '\n'.repeat(trailing) : '';
    if (chomp === '-') return text;
    if (chomp === '+') return `${text}\n${'\n'.repeat(trailing)}`;
    return `${text}\n`;
  }
}

export function parse(text) {
  if (typeof text !== 'string') throw new TypeError('YAML.parse expects a string');
  return new Parser(text).document();
}

// ---------------------------------------------------------------- stringify

const INDICATOR_START = /^[[\]{},#&*!|>'"%@`]/;

/** Would this string, written plain, read back as something else (or not parse)? */
function needsQuotes(s, { key = false } = {}) {
  if (s === '') return true;
  if (resolvePlain(s) !== s) return true;
  if (/^\s|\s$/.test(s)) return true;
  if (INDICATOR_START.test(s)) return true;
  if (/^[-?:](\s|$)/.test(s)) return true;
  if (/:(\s|$)/.test(s) || /\s#/.test(s)) return true;
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(s)) return true;
  // A document marker is only ambiguous at the start of a line: as a key, not as a value.
  if (key && /^(---|\.\.\.)/.test(s)) return true;
  if (key && /[\n\r]/.test(s)) return true;
  return false;
}

const quote = (s) => JSON.stringify(s).replace(/\u2028/g, '\\L').replace(/\u2029/g, '\\P');
const scalarString = (s, opts) => (needsQuotes(s, opts) ? quote(s) : s);

function scalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return '.nan';
    if (v === Infinity) return '.inf';
    if (v === -Infinity) return '-.inf';
    return String(v);
  }
  if (typeof v === 'bigint') return String(v);
  if (v instanceof Date) return v.toISOString();
  return scalarString(String(v));
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** Multi-line strings go out as literal blocks unless their first line starts with a space. */
function blockFor(s, ind) {
  if (!s.includes('\n') || /^[ \t]/.test(s) || /[\x00-\x08\x0b-\x1f\x7f]/.test(s.replace(/\t/g, ''))) return null;
  const trailing = /\n*$/.exec(s)[0].length;
  const header = trailing === 0 ? '|-' : trailing === 1 ? '|' : '|+';
  const content = trailing ? s.slice(0, -1) : s;
  const pad = ' '.repeat(ind);
  return { header, lines: content.split('\n').map((l) => (l === '' ? '' : pad + l)) };
}

function mapLines(obj, ind) {
  const pad = ' '.repeat(ind);
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || typeof v === 'function') continue;
    const key = scalarString(k, { key: true });
    if (isPlainObject(v) && Object.keys(v).length) out.push(`${pad}${key}:`, ...mapLines(v, ind + 2));
    else if (Array.isArray(v) && v.length) out.push(`${pad}${key}:`, ...seqLines(v, ind + 2));
    else if (typeof v === 'string' && blockFor(v, ind + 2)) {
      const b = blockFor(v, ind + 2);
      out.push(`${pad}${key}: ${b.header}`, ...b.lines);
    } else out.push(`${pad}${key}: ${inline(v)}`);
  }
  return out;
}

function seqLines(arr, ind) {
  const pad = ' '.repeat(ind);
  const out = [];
  for (const item of arr) {
    const v = item === undefined || typeof item === 'function' ? null : item;
    if ((isPlainObject(v) && Object.keys(v).length) || (Array.isArray(v) && v.length)) {
      const sub = isPlainObject(v) ? mapLines(v, ind + 2) : seqLines(v, ind + 2);
      sub[0] = `${pad}- ${sub[0].slice(ind + 2)}`;
      out.push(...sub);
    } else if (typeof v === 'string' && blockFor(v, ind + 2)) {
      const b = blockFor(v, ind + 2);
      out.push(`${pad}- ${b.header}`, ...b.lines);
    } else out.push(`${pad}- ${inline(v)}`);
  }
  return out;
}

function inline(v) {
  if (Array.isArray(v)) return '[]';
  if (isPlainObject(v)) return '{}';
  return scalar(v);
}

export function stringify(value) {
  if (isPlainObject(value)) return Object.keys(value).length ? `${mapLines(value, 0).join('\n')}\n` : '{}\n';
  if (Array.isArray(value)) return value.length ? `${seqLines(value, 0).join('\n')}\n` : '[]\n';
  if (typeof value === 'string' && blockFor(value, 2)) {
    const b = blockFor(value, 2);
    return `${b.header}\n${b.lines.join('\n')}\n`;
  }
  return `${scalar(value)}\n`;
}

export { YamlError };
export default { parse, stringify };
