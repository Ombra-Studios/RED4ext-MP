#!/usr/bin/env node
"use strict";
// Build-time extractor for RED4ext.SDK generated engine enums.
// Usage: node tools/gen-native-enums.cjs <path-to-RED4ext.SDK> [--out src/native-enums.js]
// Reads header text only. Nothing from the SDK is compiled, executed or evaluated.
//
// Engine name rule (checked against every header): the SDK places native types in
// RED4ext::<ns...>::<Name> and emits `using <ns...concatenated><Name> = <ns...>::<Name>;`
// e.g. AI::action::ParamsPackageTypes -> AIactionParamsPackageTypes, game::DamageListenerPipelineType
// -> gameDamageListenerPipelineType. Enums directly in RED4ext keep their name. Further `using`
// lines are script aliases (DMGPipelineType, ConfigChangeReason). A `static constexpr const char*
// NAME = "..."` constant, if a header ever provides one, takes precedence over the rule.
const fs = require("node:fs");
const path = require("node:path");

const GENERATED = ["include", "RED4ext", "Scripting", "Natives", "Generated"];
const MAX_FILES = 20000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const TYPES = Object.freeze({
  int8_t: [1, true], int16_t: [2, true], int32_t: [4, true], int64_t: [8, true],
  uint8_t: [1, false], uint16_t: [2, false], uint32_t: [4, false], uint64_t: [8, false],
});
const TYPE_NAMES = Object.keys(TYPES);

function fail(file, line, message) {
  const error = Error(file + ":" + line + ": " + message);
  error.code = "NATIVE_ENUM_PARSE";
  throw error;
}

// Replaces comments with spaces while keeping newlines, so token lines stay exact.
function stripComments(text) {
  let out = "";
  for (let i = 0; i < text.length;) {
    const c = text[i], n = text[i + 1];
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") { out += " "; i++; } }
    else if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return null;
      for (; i < end + 2; i++) out += text[i] === "\n" ? "\n" : " ";
    } else if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"' && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1;
      if (text[i] !== '"') return null;
      out += text.slice(start, ++i);
    } else { out += c; i++; }
  }
  return out;
}

function tokenize(text, file) {
  const clean = stripComments(text);
  if (clean === null) fail(file, 1, "unterminated comment or string literal");
  const tokens = [];
  const re = /[ \t\r\f\v]+|\n|([A-Za-z_]\w*)|(0[xX][0-9A-Fa-f]+|\d+)([uUlL]*)|("(?:[^"\\\n]|\\.)*")|(<<|>>|::|[{}();,=:|&^~+\-*<>])|(.)/y;
  let line = 1, m, lineStart = true;
  while (re.lastIndex < clean.length && (m = re.exec(clean))) {
    const s = m[0];
    if (s === "\n") { line++; lineStart = true; continue; }
    if (/^[ \t\r\f\v]+$/.test(s)) continue;
    if (lineStart && s === "#") { // preprocessor directive: skip the line
      const nl = clean.indexOf("\n", re.lastIndex);
      re.lastIndex = nl < 0 ? clean.length : nl;
      continue;
    }
    lineStart = false;
    if (m[1]) tokens.push({ t: "id", v: s, line });
    else if (m[2]) tokens.push({ t: "num", v: m[2], line });
    else if (m[4]) tokens.push({ t: "str", v: m[4], line });
    else tokens.push({ t: "op", v: s, line }); // other punctuation; the evaluator rejects it
  }
  return tokens;
}

// Tiny precedence-climbing evaluator over BigInt. Never uses eval or Function.
function evaluate(tokens, members, enumName, file) {
  let i = 0;
  const peek = () => tokens[i];
  const line = () => (tokens[i] || tokens[tokens.length - 1]).line;
  const binary = { "|": 1, "^": 2, "&": 3, "<<": 4, ">>": 4, "+": 5, "-": 5 };
  function primary() {
    const tok = tokens[i++];
    if (!tok) fail(file, line(), "missing operand in enumerator value");
    if (tok.t === "num") return BigInt(tok.v);
    if (tok.t === "op" && (tok.v === "-" || tok.v === "~" || tok.v === "+")) {
      const v = primary();
      return tok.v === "-" ? -v : tok.v === "~" ? ~v : v;
    }
    if (tok.t === "op" && tok.v === "(") {
      const v = expr(0);
      const close = tokens[i++];
      if (!close || close.v !== ")") fail(file, tok.line, "missing ')' in enumerator value");
      return v;
    }
    if (tok.t === "id") {
      let name = tok.v;
      if (peek() && peek().v === "::") { // Enum::Member qualification of the same enum only
        if (name !== enumName) fail(file, tok.line, "unsupported qualified reference " + name + "::");
        i++;
        const next = tokens[i++];
        if (!next || next.t !== "id") fail(file, tok.line, "bad qualified reference");
        name = next.v;
      }
      if (peek() && peek().v === "(") fail(file, tok.line, "unsupported expression: call of " + name);
      if (!members.has(name)) fail(file, tok.line, "unsupported expression: unknown identifier " + name);
      return members.get(name);
    }
    fail(file, tok.line, "unsupported expression token " + JSON.stringify(tok.v));
  }
  function expr(min) {
    let left = primary();
    for (;;) {
      const tok = peek();
      if (!tok || tok.v === ")") return left; // caller checks parentheses and leftovers
      const p = tok.t === "op" ? binary[tok.v] : undefined;
      if (p === undefined) fail(file, tok.line, "unsupported expression token " + JSON.stringify(tok.v));
      if (p < min) return left;
      i++;
      const right = expr(p + 1);
      if ((tok.v === "<<" || tok.v === ">>") && (right < 0n || right > 63n)) fail(file, tok.line, "shift count out of range");
      left = tok.v === "|" ? left | right : tok.v === "^" ? left ^ right : tok.v === "&" ? left & right
        : tok.v === "<<" ? left << right : tok.v === ">>" ? left >> right : tok.v === "+" ? left + right : left - right;
    }
  }
  if (!tokens.length) fail(file, 0, "empty enumerator value");
  const value = expr(0);
  if (i !== tokens.length) fail(file, tokens[i].line, "unsupported expression token " + JSON.stringify(tokens[i].v));
  return value;
}

function parseEnumBody(tokens, start, enumName, type, file) {
  const [size, signed] = TYPES[type];
  const bits = BigInt(size * 8);
  const min = signed ? -(1n << (bits - 1n)) : 0n, max = signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
  const members = new Map(), list = [];
  let i = start, next = 0n;
  for (;;) {
    const tok = tokens[i];
    if (!tok) fail(file, tokens[tokens.length - 1].line, "unterminated enum " + enumName);
    if (tok.v === "}") { i++; break; }
    if (tok.t !== "id") fail(file, tok.line, "expected enumerator name in " + enumName + ", got " + JSON.stringify(tok.v));
    if (members.has(tok.v)) fail(file, tok.line, "duplicate enumerator " + tok.v + " in " + enumName);
    i++;
    let value = next;
    if (tokens[i] && tokens[i].v === "=") {
      i++;
      const exprTokens = [];
      for (; tokens[i]; i++) {
        const v = tokens[i].v;
        if (v === "," || v === "}") break; // no comma operator; unbalanced parens fail in evaluate
        if (v === "{" || v === ";") fail(file, tokens[i].line, "unsupported expression token " + JSON.stringify(v));
        exprTokens.push(tokens[i]);
      }
      if (!exprTokens.length) fail(file, tok.line, "missing value for " + tok.v);
      value = evaluate(exprTokens, members, enumName, file);
    }
    if (value < min || value > max) fail(file, tok.line, tok.v + " = " + value + " out of range for " + type);
    members.set(tok.v, value);
    list.push([tok.v, value]);
    next = value + 1n;
    if (tokens[i] && tokens[i].v === ",") i++;
    else if (!tokens[i] || tokens[i].v !== "}") fail(file, (tokens[i] || tok).line, "expected ',' or '}' after " + tok.v);
  }
  if (!tokens[i] || tokens[i].v !== ";") fail(file, (tokens[i] || tokens[i - 1]).line, "expected ';' after enum " + enumName);
  return { members: list, end: i + 1 };
}

function readQualified(tokens, i, file) {
  const parts = [];
  if (tokens[i] && tokens[i].v === "::") i++; // leading global qualifier
  for (;;) {
    const tok = tokens[i];
    if (!tok || tok.t !== "id") fail(file, (tok || tokens[i - 1]).line, "expected identifier");
    parts.push(tok.v);
    i++;
    if (!tokens[i] || tokens[i].v !== "::") return { parts, end: i };
    i++;
  }
}

// Parses one header. Returns [{name, cppName, type, members:[[name, BigInt]], aliases, line}].
function parseHeader(text, file) {
  const tokens = tokenize(text, file);
  const stack = []; // entries: array of namespace segments, or null for other braces
  const enums = [], usings = [], names = [];
  for (let i = 0; i < tokens.length;) {
    const tok = tokens[i];
    const ns = () => stack.filter(Boolean).flat();
    if (tok.v === "namespace") {
      if (tokens[i + 1] && tokens[i + 1].v === "{") { stack.push([]); i += 2; continue; }
      const q = readQualified(tokens, i + 1, file);
      if (tokens[q.end] && tokens[q.end].v === "{") { stack.push(q.parts); i = q.end + 1; continue; }
      fail(file, tok.line, "unsupported namespace declaration");
    }
    if (tok.v === "enum" && tokens[i + 1] && tokens[i + 1].t === "id") {
      let j = i + 1;
      if (tokens[j].v !== "class" && tokens[j].v !== "struct") fail(file, tok.line, "unscoped enum is not supported");
      j++;
      const nameTok = tokens[j++];
      if (!nameTok || nameTok.t !== "id") fail(file, tok.line, "expected enum name");
      let type = "int32_t"; // C++ default underlying type of a scoped enum is int
      if (tokens[j] && tokens[j].v === ":") {
        const q = readQualified(tokens, j + 1, file);
        type = q.parts[q.parts.length - 1];
        if (q.parts.length > 2 || (q.parts.length === 2 && q.parts[0] !== "std")) fail(file, nameTok.line, "unsupported underlying type " + q.parts.join("::"));
        if (!TYPES[type]) fail(file, nameTok.line, "unsupported underlying type " + type);
        j = q.end;
      }
      if (!tokens[j] || tokens[j].v !== "{") fail(file, nameTok.line, "opaque or malformed enum declaration " + nameTok.v);
      const body = parseEnumBody(tokens, j + 1, nameTok.v, type, file);
      const space = ns();
      if (space[0] !== "RED4ext") fail(file, nameTok.line, "enum " + nameTok.v + " outside namespace RED4ext");
      if (stack.some(e => e === null)) fail(file, nameTok.line, "enum " + nameTok.v + " nested inside a class");
      const inner = space.slice(1);
      enums.push({ cppName: inner.concat(nameTok.v).join("::"), ns: inner, short: nameTok.v, type, members: body.members, line: nameTok.line });
      i = body.end;
      continue;
    }
    if (tok.v === "using" && tokens[i + 1] && tokens[i + 1].t === "id" && tokens[i + 2] && tokens[i + 2].v === "=") {
      const q = readQualified(tokens, i + 3, file);
      if (!tokens[q.end] || tokens[q.end].v !== ";") fail(file, tok.line, "unsupported using declaration");
      usings.push({ alias: tokens[i + 1].v, target: ns().slice(1).concat(q.parts).join("::"), line: tok.line });
      i = q.end + 1;
      continue;
    }
    if (tok.v === "NAME" && tokens[i - 1] && tokens[i - 1].v === "*" && tokens[i + 1] && tokens[i + 1].v === "=") {
      const s = tokens[i + 2];
      if (!s || s.t !== "str" || !tokens[i + 3] || tokens[i + 3].v !== ";") fail(file, tok.line, "unsupported NAME constant");
      // Class NAME constants describe the class, not an enum; only namespace-scope ones count.
      if (!stack.some(e => e === null)) names.push({ value: JSON.parse(s.v), line: tok.line });
      i += 4;
      continue;
    }
    if (tok.v === "{") stack.push(null);
    else if (tok.v === "}") { if (!stack.length) fail(file, tok.line, "unbalanced '}'"); stack.pop(); }
    i++;
  }
  if (stack.length) fail(file, tokens.length ? tokens[tokens.length - 1].line : 1, "unbalanced '{'");
  if (names.length && enums.length && (names.length !== 1 || enums.length !== 1)) fail(file, names[0].line, "ambiguous NAME constant");
  for (const e of enums) {
    const ruleName = e.ns.join("") + e.short;
    const aliases = usings.filter(u => u.target === e.cppName || (e.ns.length === 0 && u.target === e.short)).map(u => u.alias);
    if (e.ns.length && !aliases.includes(ruleName)) fail(file, e.line, "naming rule mismatch: no alias " + ruleName + " for " + e.cppName);
    e.name = names.length ? names[0].value : ruleName;
    e.aliases = [...new Set(aliases.filter(a => a !== e.name))].sort();
    delete e.short; delete e.ns;
  }
  return enums;
}

function walk(root) {
  const files = [];
  (function visit(dir) {
    for (const entry of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) visit(full);
      else if (st.isFile() && entry.endsWith(".hpp")) {
        if (files.length >= MAX_FILES) throw Error("more than " + MAX_FILES + " headers under " + root);
        if (st.size > MAX_FILE_BYTES) throw Error(full + ": header larger than 2 MiB");
        files.push(full);
      }
    }
  })(root);
  return files;
}

// Reads .git/HEAD as text (never runs git). Returns a 40-hex commit or null.
function readCommit(sdkRoot) {
  try {
    const gitDir = path.join(sdkRoot, ".git");
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref: (refs\/[\w./-]+)$/.exec(head);
    if (!ref || ref[1].includes("..")) return null;
    try {
      const v = fs.readFileSync(path.join(gitDir, ...ref[1].split("/")), "utf8").trim();
      if (/^[0-9a-f]{40}$/.test(v)) return v;
    } catch {}
    const packed = fs.readFileSync(path.join(gitDir, "packed-refs"), "utf8");
    for (const line of packed.split("\n")) {
      const m = /^([0-9a-f]{40}) (\S+)$/.exec(line.trim());
      if (m && m[2] === ref[1]) return m[1];
    }
  } catch {}
  return null;
}

const jsValue = v => (v >= -(2n ** 53n) + 1n && v <= 2n ** 53n - 1n ? Number(v) : v.toString());

// Encoding per enum: [name, typeIndex, aliases|0, "A,B,C", values]
// values: number s => sequential s, s+1, ...; array => first absolute then deltas;
// ["s", ...] => absolute values, decimal strings for values outside the safe integer range.
function encodeValues(members) {
  if (!members.length) return 0;
  const vals = members.map(m => m[1]);
  const safe = v => v >= -(2n ** 53n) + 1n && v <= 2n ** 53n - 1n;
  if (!vals.every(safe) || vals.some((v, i) => i && !safe(v - vals[i - 1]))) return ["s"].concat(vals.map(jsValue));
  if (vals.every((v, i) => v === vals[0] + BigInt(i))) return Number(vals[0]);
  return vals.map((v, i) => Number(i ? v - vals[i - 1] : v));
}

const RUNTIME = `
  const T = ${JSON.stringify(TYPE_NAMES)};
  const Z = ${JSON.stringify(TYPE_NAMES.map(t => TYPES[t]))};
  const index = new Map(), alias = new Map(), cache = new Map();
  for (let i = 0; i < D.length; i++) index.set(D[i][0], i);
  for (let i = 0; i < D.length; i++) if (D[i][2]) for (const a of D[i][2]) if (!index.has(a) && !alias.has(a)) alias.set(a, i);
  const all = Object.freeze(D.map(e => e[0]));
  function name(n) { if (typeof n !== "string") throw TypeError("Enum name must be a string"); return n; }
  function find(n) { n = name(n); const i = index.has(n) ? index.get(n) : alias.get(n); return i === undefined ? -1 : i; }
  function decode(i) {
    if (cache.has(i)) return cache.get(i);
    const e = D[i], names = e[3] ? e[3].split(",") : [], spec = e[4], members = [], byName = new Map(), byValue = new Map();
    for (let k = 0, v = 0; k < names.length; k++) {
      if (typeof spec === "number") v = spec + k;
      else if (spec[0] === "s") v = spec[k + 1];
      else v = k ? v + spec[k] : spec[0];
      members.push(Object.freeze({name: names[k], value: v}));
      byName.set(names[k], v);
      if (!byValue.has(String(v))) byValue.set(String(v), names[k]);
    }
    const t = T[e[1]];
    const out = {info: Object.freeze({name: e[0], type: t, size: Z[e[1]][0], signed: Z[e[1]][1], aliases: Object.freeze(e[2] ? e[2].slice() : []), members: Object.freeze(members)}), byName, byValue};
    cache.set(i, out);
    return out;
  }
  function valueKey(v) {
    if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : null;
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "string" && /^-?(0|[1-9][0-9]*)$/.test(v) && v !== "-0") return v;
    throw TypeError("Enum value must be an integer number, bigint or decimal string");
  }
  function get(n) { const i = find(n); return i < 0 ? null : decode(i).info; }
  function has(n) { return find(n) >= 0; }
  function names() { return all; }
  function valueName(n, v) { const k = valueKey(v), i = find(n); if (i < 0 || k === null) return null; const r = decode(i).byValue.get(k); return r === undefined ? null : r; }
  function valueOf(n, m) { if (typeof m !== "string") throw TypeError("Member name must be a string"); const i = find(n); if (i < 0) return null; const r = decode(i).byName.get(m); return r === undefined ? null : r; }
  return Object.freeze({count: D.length, get, has, names, valueName, valueOf, source: S});`;

function generate(sdkRoot) {
  const root = path.join(sdkRoot, ...GENERATED);
  if (!fs.existsSync(root)) throw Error("Generated headers not found: " + root);
  const files = walk(root);
  const enums = [];
  let inventory = 0;
  const inventoryFiles = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(sdkRoot, file).split(path.sep).join("/");
    if (/\benum\s+class\b/.test(text)) { inventory++; inventoryFiles.push(rel); } // separate raw-text scan
    if (!/\benum\b/.test(text)) continue;
    for (const e of parseHeader(text, rel)) { e.file = rel; enums.push(e); }
  }
  enums.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (let i = 1; i < enums.length; i++) if (enums[i].name === enums[i - 1].name) throw Error("duplicate engine enum " + enums[i].name + " in " + enums[i - 1].file + " and " + enums[i].file);
  const perFile = new Map();
  for (const e of enums) perFile.set(e.file, (perFile.get(e.file) || 0) + 1);
  const mismatch = inventoryFiles.filter(f => perFile.get(f) !== 1).concat([...perFile.keys()].filter(f => !inventoryFiles.includes(f)));
  const commit = readCommit(sdkRoot);
  const data = enums.map(e => [e.name, TYPE_NAMES.indexOf(e.type), e.aliases.length ? e.aliases : 0, e.members.map(m => m[0]).join(","), encodeValues(e.members)]);
  const members = enums.reduce((n, e) => n + e.members.length, 0);
  const source = { sdk: "RED4ext.SDK", license: "MIT", commit, headers: inventory, generator: "tools/gen-native-enums.cjs" };
  const text = "// Generated by tools/gen-native-enums.cjs from RED4ext.SDK (MIT, see docs/UPSTREAM-RED4ext-LICENSE.txt). Do not edit.\n" +
    "// Upstream commit: " + (commit || "unknown") + "\n" +
    "const RED4extMPNativeEnums = (() => {\n  const S = Object.freeze(" + JSON.stringify(source) + ");\n  const D = [\n" +
    data.map(d => JSON.stringify(d)).join(",\n") + "\n  ];" + RUNTIME + "\n})();\n";
  return { text, stats: { enums: enums.length, members, headers: files.length, inventory, mismatch, bytes: Buffer.byteLength(text), commit } };
}

function writeAtomic(out, text) {
  const tmp = out + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, out); } catch (error) { try { fs.unlinkSync(tmp); } catch {} throw error; }
}

function main(argv) {
  const args = argv.slice();
  let out = path.join(__dirname, "..", "src", "native-enums.js"), sdk = null;
  while (args.length) {
    const a = args.shift();
    if (a === "--out") { out = args.shift(); if (!out) throw Error("--out needs a path"); }
    else if (!sdk) sdk = a;
    else throw Error("unexpected argument " + a);
  }
  if (!sdk) throw Error("usage: node tools/gen-native-enums.cjs <path-to-RED4ext.SDK> [--out src/native-enums.js]");
  const { text, stats } = generate(path.resolve(sdk));
  if (stats.mismatch.length || stats.enums !== stats.inventory) {
    console.error("Inventory mismatch: " + stats.enums + " enums vs " + stats.inventory + " headers with enum class");
    for (const f of stats.mismatch) console.error("  " + f);
    return 1;
  }
  writeAtomic(path.resolve(out), text);
  console.log("enums=" + stats.enums + " members=" + stats.members + " headers=" + stats.headers + " inventory=" + stats.inventory + " bytes=" + stats.bytes + " commit=" + (stats.commit || "unknown"));
  return 0;
}

module.exports = { parseHeader, generate, readCommit, encodeValues, writeAtomic, main };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
