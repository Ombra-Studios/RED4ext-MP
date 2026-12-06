#!/usr/bin/env node
"use strict";
// Build-time extractor for RED4ext.SDK generated engine classes and bitfields (metadata only).
// Usage: node tools/gen-native-classes.cjs <path-to-RED4ext.SDK> [--out src/native-classes.js]
// Reads header text only. Nothing from the SDK is compiled, executed or evaluated.
//
// The headers are written by RED4ext.SDK include/RED4ext/Dump/Reflection-inl.hpp. This parser inverts that
// writer line by line and fails closed (file:line) on anything it does not recognise:
// - class: `struct [__declspec(align(0x10)) ]Name[ : Parent]` + `NAME`/`ALIAS` constants, one line per property
//   `<type> <name>; // <hex offset>[ -- <original name>]`, gap fillers `uint8_t unkXX[0xEND - 0xSTART]; // XX`
//   (skipped: not reflected properties) and `RED4EXT_ASSERT_SIZE(Name, 0x..);` after the body.
// - bitfield: struct without NAME whose lines are `uintN_t <bit> : 1; // <index>[ <original name>]`; bits without
//   a name are written as `b<index>` (BitfieldFileDescriptor) and become null here.
// - 82 headers keep the generated declaration inside a block comment because a hand-written type replaces it
//   (Scripting/Natives/*.hpp); the commented declaration is parsed and flagged `override`.
// - engine names: NAME constant for classes; for referenced types the writer's QualifiedType rule
//   (prefix namespaces joined, e.g. game::ui::X -> gameuiX) and the inverse of TypeToString's s_typeMap.
// - containers use the local rttiSystem spelling: array:T, handle:T, whandle:T, rRef:T, raRef:T, static:N,T,
//   native:N,T; LegacySingleChannelCurve is curveData:T. RT_FixedArray placeholders keep the engine name.
//   curveData:T and the RT_FixedArray names are engine spellings that src/rtti-registry.js does not parse yet.
// Headers with `enum class` belong to tools/gen-native-enums.cjs and are skipped (they must not define a struct).
const fs = require("node:fs");
const path = require("node:path");
const { readCommit, writeAtomic } = require("./gen-native-enums.cjs");

const GENERATED = ["include", "RED4ext", "Scripting", "Natives", "Generated"];
const MAX_FILES = 20000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
// Inverse of TypeToString s_typeMap (Dump/Reflection-inl.hpp).
const SCALARS = Object.freeze({
  int8_t: "Int8", int16_t: "Int16", int32_t: "Int32", int64_t: "Int64",
  uint8_t: "Uint8", uint16_t: "Uint16", uint32_t: "Uint32", uint64_t: "Uint64",
  float: "Float", bool: "Bool", CString: "String", ItemID: "gameItemID", double: "Double",
});
const TEMPLATES = Object.freeze({ DynArray: "array", Handle: "handle", WeakHandle: "whandle", Ref: "rRef", RaRef: "raRef", CurveData: "curveData" });
const FIXED = Object.freeze({ StaticArray: "static", NativeArray: "native" });
const BIT_TYPES = Object.freeze({ uint8_t: 1, uint16_t: 2, uint32_t: 4, uint64_t: 8 });
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const QUALIFIED = /^[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*$/;
// Hand-written base types that catalog parents may name (not generated, so not in the catalog), with their own C++
// parent: include/RED4ext/Scripting/IScriptable.hpp (IScriptable : ISerializable), ISerializable.hpp (root),
// GameEngine.hpp (CGameEngine : BaseGameEngine : CBaseEngine, CBaseEngine root). isA() follows this table; a parent
// outside both the catalog and this table stops generation.
const EXTERNAL_BASES = Object.freeze({ BaseGameEngine: "CBaseEngine", CBaseEngine: null, CGameEngine: "BaseGameEngine", IScriptable: "ISerializable", ISerializable: null });
const RESERVED = /[|,:~\u0000-\u001f\u007f]/; // encoding separators; names containing them fail closed

function fail(file, line, message) {
  const error = Error(file + ":" + line + ": " + message);
  error.code = "NATIVE_CLASS_PARSE";
  throw error;
}

const ruleName = cpp => cpp.split("::").join("");

// Splits template arguments at top-level commas.
function splitArgs(text, file, line) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "<") depth++;
    else if (c === ">") { if (--depth < 0) fail(file, line, "unbalanced '>' in type"); }
    else if (c === "," && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  if (depth !== 0) fail(file, line, "unbalanced '<' in type");
  out.push(text.slice(start).trim());
  return out;
}

// C++ property type text -> engine type name. refs collects qualified names for the cross-check.
function convertType(text, file, line, refs) {
  text = text.trim();
  if (!text.length || text.length > 1024) fail(file, line, "bad property type");
  const unhandled = /^std::array<uint8_t, ([1-9][0-9]*)>\/\* UNHANDLED: (\S+) \((RT_[A-Za-z]+)\) \*\/$/.exec(text);
  if (unhandled) return unhandled[2];
  if (text.includes("/*") || text.includes("*/")) fail(file, line, "unsupported comment in property type");
  // A Simple type whose engine name holds ':' (e.g. "ChannelCurve:Float"): QualifiedType stripped a lowercase prefix
  // that was not a known namespace, so the engine name cannot be recovered from the header. Kept verbatim, marked "!".
  if (/^[A-Z][A-Za-z0-9_]*:[A-Z][A-Za-z0-9_]*$/.test(text)) return "!" + text;
  const tpl = /^([A-Za-z_][A-Za-z0-9_]*)<(.*)>$/.exec(text);
  if (tpl) {
    const args = splitArgs(tpl[2], file, line);
    if (Object.prototype.hasOwnProperty.call(TEMPLATES, tpl[1])) {
      if (args.length !== 1) fail(file, line, tpl[1] + " expects one type argument");
      return TEMPLATES[tpl[1]] + ":" + convertType(args[0], file, line, refs);
    }
    if (Object.prototype.hasOwnProperty.call(FIXED, tpl[1])) {
      if (args.length !== 2 || !/^[1-9][0-9]{0,3}$/.test(args[1])) fail(file, line, tpl[1] + " expects <type, length>");
      return FIXED[tpl[1]] + ":" + args[1] + "," + convertType(args[0], file, line, refs);
    }
    fail(file, line, "unsupported template " + tpl[1]);
  }
  if (!QUALIFIED.test(text)) fail(file, line, "unsupported property type " + JSON.stringify(text));
  if (Object.prototype.hasOwnProperty.call(SCALARS, text)) return SCALARS[text];
  if (/^(u?int(8|16|32|64)_t|char|short|int|long|unsigned|void|std::.*)$/.test(text)) fail(file, line, "unsupported fundamental type " + text);
  const name = ruleName(text);
  if (refs) refs.push({ cpp: text, name, file, line });
  return name;
}

const SKIP_LINE = /^(#pragma once|#include <[A-Za-z0-9_./]+>|\/\/.*)$/;
const NS_OPEN = /^namespace ([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*)( \{)?$/;
const NS_FORWARD = /^namespace [A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)* \{ (?:struct|enum class) [A-Za-z_][A-Za-z0-9_]*(?: : [A-Za-z0-9_:]+)?; \}$/;
const STRUCT = /^struct (__declspec\(align\(0x([0-9A-F]+)\)\) )?([A-Za-z_][A-Za-z0-9_]*)(?: : ([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*))?$/;
const MEMBER = /^    (?:alignas\(([0-9]+)\) )?(.+) ([A-Za-z_][A-Za-z0-9_]*)(?:\[0x([0-9A-F]+) - 0x([0-9A-F]+)\])?; \/\/ ([0-9A-F]+)(?: -- (.*))?$/;
const BIT = /^    (uint8_t|uint16_t|uint32_t|uint64_t) ([A-Za-z_][A-Za-z0-9_]*) : 1; \/\/ ([0-9]+)(?: (.+))?$/;
const NAME_CONST = /^    static constexpr const char\* NAME = "([^"\\]*)";$/;
const ALIAS_CONST = /^    static constexpr const char\* ALIAS = (?:"([^"\\]*)"|NAME);$/;
const ASSERT = /^RED4EXT_ASSERT_SIZE\(([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*), 0x([0-9A-F]+)\);$/;
const USING = /^using ([A-Za-z_][A-Za-z0-9_]*) = ([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*);$/;

// Parses the declarations of one text block (whole header or the inside of its block comment).
function parseBlock(lines, firstLine, file, override, refs) {
  const stack = [], types = [], usings = [], asserts = [];
  let cur = null, expectBrace = null, pendingNs = null;
  const ns = () => stack.flat();
  for (let k = 0; k < lines.length; k++) {
    const raw = lines[k].replace(/\r$/, ""), line = firstLine + k, text = raw.replace(/\s+$/, "");
    if (!text.length) continue;
    if (expectBrace) {
      if (text !== "{") fail(file, line, "expected '{' after " + expectBrace.what);
      if (expectBrace.ns) stack.push(expectBrace.ns); else cur = expectBrace.struct;
      expectBrace = null;
      continue;
    }
    if (cur) {
      let m;
      if (text === "};") {
        if (cur.kind === "class" && cur.name === null) fail(file, line, "struct " + cur.short + " has no NAME constant");
        if (cur.kind === "class" && cur.alias === undefined) fail(file, line, "struct " + cur.short + " has no ALIAS constant");
        types.push(cur); cur = null;
        continue;
      }
      if ((m = NAME_CONST.exec(text))) {
        if (cur.name !== null || cur.fields.length || cur.bits.length) fail(file, line, "unexpected NAME constant");
        if (!IDENT.test(m[1])) fail(file, line, "invalid NAME " + JSON.stringify(m[1]));
        cur.name = m[1]; cur.kind = "class";
        continue;
      }
      if ((m = ALIAS_CONST.exec(text))) {
        if (cur.name === null || cur.alias !== undefined) fail(file, line, "ALIAS without NAME");
        if (m[1] !== undefined && !IDENT.test(m[1])) fail(file, line, "invalid ALIAS " + JSON.stringify(m[1]));
        cur.alias = m[1] === undefined || m[1] === cur.name ? null : m[1];
        continue;
      }
      if (text === "#pragma warning(suppress : 4324)") continue;
      if ((m = BIT.exec(text))) {
        if (cur.name !== null || cur.fields.length) fail(file, line, "bit line inside a class");
        const width = BIT_TYPES[m[1]], index = Number(m[3]);
        if (cur.bitWidth === undefined) cur.bitWidth = width;
        if (cur.bitWidth !== width) fail(file, line, "mixed bitfield widths");
        if (index !== cur.bits.length || index >= width * 8) fail(file, line, "bit index out of order: " + index);
        let bit = m[4] !== undefined ? m[4] : m[2];
        if (m[4] === undefined && bit === "b" + index) bit = null; // unnamed bit placeholder
        if (bit !== null && (!bit.length || bit.length > 256 || RESERVED.test(bit))) fail(file, line, "unsupported bit name " + JSON.stringify(bit));
        cur.bits.push(bit); cur.kind = "bitfield";
        continue;
      }
      if ((m = MEMBER.exec(text))) {
        if (cur.name === null) fail(file, line, "property before NAME constant");
        const offset = parseInt(m[6], 16);
        if (m[4] !== undefined) { // gap filler, not a reflected property
          if (m[2] !== "uint8_t" || !/^unk[0-9A-F]+$/.test(m[3]) || parseInt(m[3].slice(3), 16) !== offset || parseInt(m[5], 16) !== offset || parseInt(m[4], 16) <= offset || m[7] !== undefined || m[1] !== undefined) fail(file, line, "malformed gap filler " + m[3]);
          continue;
        }
        const name = m[7] !== undefined ? m[7] : m[3];
        if (!name.length || name.length > 256 || RESERVED.test(name)) fail(file, line, "unsupported property name " + JSON.stringify(name));
        if (cur.fields.some(f => f.name === name)) fail(file, line, "duplicate property " + name);
        if (cur.fields.length && offset < cur.fields[cur.fields.length - 1].offset) fail(file, line, "property offsets out of order");
        cur.fields.push({ name, type: convertType(m[2], file, line, refs), offset });
        continue;
      }
      fail(file, line, "unsupported line in struct " + cur.short + ": " + JSON.stringify(text.slice(0, 120)));
    }
    let m;
    if (SKIP_LINE.test(text)) continue;
    if (text === "/*" || text === "*/") fail(file, line, "unexpected block comment");
    if (NS_FORWARD.test(text)) continue;
    if ((m = NS_OPEN.exec(text))) {
      const parts = m[1].split("::");
      if (!stack.length && parts[0] !== "RED4ext") fail(file, line, "namespace " + m[1] + " outside namespace RED4ext");
      const seg = stack.length ? parts : parts.slice(1);
      if (m[2]) stack.push(seg); else expectBrace = { ns: seg, what: "namespace " + m[1] };
      continue;
    }
    if (/^\}(?: \/\/ namespace [A-Za-z0-9_:]+)?$/.test(text)) {
      if (!stack.length) fail(file, line, "unbalanced '}'");
      stack.pop();
      continue;
    }
    if (/^struct [A-Za-z_][A-Za-z0-9_]*;$/.test(text)) continue; // forward declaration
    if ((m = STRUCT.exec(text))) {
      if (!stack.length) fail(file, line, "struct " + m[3] + " outside namespace RED4ext");
      const align = m[2] !== undefined ? parseInt(m[2], 16) : null;
      if (align !== null && align !== 16) fail(file, line, "unsupported alignment 0x" + m[2]);
      const space = ns();
      expectBrace = { struct: { short: m[3], ns: space, cpp: space.concat(m[3]).join("::"), parentCpp: m[4] || null, align, name: null, alias: undefined,
        kind: "class", fields: [], bits: [], file, line, override }, what: "struct " + m[3] };
      continue;
    }
    if ((m = ASSERT.exec(text))) { asserts.push({ cpp: ns().concat(m[1].split("::")).join("::"), size: parseInt(m[2], 16), line }); continue; }
    if ((m = USING.exec(text))) { usings.push({ alias: m[1], target: ns().concat(m[2].split("::")).join("::"), line }); continue; }
    if (/^enum class\b/.test(text)) fail(file, line, "enum in a class header");
    fail(file, line, "unsupported line: " + JSON.stringify(text.slice(0, 120)));
  }
  if (expectBrace) fail(file, firstLine + lines.length - 1, "missing '{' after " + expectBrace.what);
  if (cur) fail(file, cur.line, "unterminated struct " + cur.short);
  if (stack.length) fail(file, firstLine + lines.length - 1, "unbalanced '{'");
  return { types, usings, asserts };
}

// Parses one header. Returns [{name, kind, alias, parent, size, align, fields|bits, override, file, line, cpp}].
function parseHeader(text, file, refs) {
  if (typeof text !== "string") fail(file, 1, "header is not text");
  const lines = text.split("\n");
  const live = [], comment = [];
  let commentStart = -1, inComment = false;
  for (let k = 0; k < lines.length; k++) {
    const t = lines[k].replace(/\s+$/, "");
    if (inComment) {
      if (t === "*/") { inComment = false; continue; }
      if (t.includes("*/")) fail(file, k + 1, "unsupported block comment layout");
      comment.push(lines[k]); live.push("");
      continue;
    }
    if (t === "/*") {
      if (commentStart >= 0) fail(file, k + 1, "more than one block comment");
      inComment = true; commentStart = k + 1; live.push("");
      continue;
    }
    if (/^\s*\/\*/.test(t)) fail(file, k + 1, "unsupported block comment layout");
    live.push(lines[k]);
  }
  if (inComment) fail(file, commentStart, "unterminated block comment");
  const main = parseBlock(live, 1, file, false, refs);
  let block = main, override = false;
  if (commentStart >= 0) {
    if (main.types.length) fail(file, commentStart, "block comment next to a live declaration");
    const inner = parseBlock(comment, commentStart + 1, file, true, refs);
    if (inner.types.length !== 1) fail(file, commentStart, "commented declaration must define exactly one struct");
    // The live part keeps only RED4EXT_ASSERT_SIZE for the hand-written type; it must agree with the comment.
    const t = inner.types[0], a = inner.asserts.find(x => x.cpp === t.cpp);
    const liveAssert = main.asserts.find(x => x.cpp === t.cpp);
    if (!a || !liveAssert || liveAssert.size !== a.size) fail(file, commentStart, "size of hand-written " + t.short + " does not match the commented declaration");
    block = inner; override = true;
  }
  const out = [];
  for (const t of block.types) {
    const a = block.asserts.filter(x => x.cpp === t.cpp);
    if (a.length !== 1) fail(file, t.line, "missing or repeated RED4EXT_ASSERT_SIZE for " + t.short);
    const size = a[0].size;
    const rule = ruleName(t.cpp);
    let name = t.kind === "class" ? t.name : rule;
    let alias = t.kind === "class" ? t.alias : null;
    if (t.kind === "bitfield") {
      if (!t.bits.length) fail(file, t.line, "empty bitfield " + t.short);
      if (t.bitWidth !== size || t.bits.length !== size * 8) fail(file, t.line, "bitfield " + t.short + " size mismatch");
      if (t.parentCpp || t.align !== null) fail(file, t.line, "bitfield " + t.short + " with parent or alignment");
      const al = block.usings.filter(u => u.target === t.cpp).map(u => u.alias).filter(x => x !== name);
      if (al.length > 1) fail(file, t.line, "ambiguous bitfield alias");
      alias = al[0] || null;
    } else {
      if (name !== rule) fail(file, t.line, "naming rule mismatch: NAME " + name + " for " + t.cpp);
      if (t.fields.length && t.fields[t.fields.length - 1].offset >= size) fail(file, t.line, "property offset beyond size in " + t.short);
    }
    if (RESERVED.test(name) || (alias && RESERVED.test(alias))) fail(file, t.line, "unsupported type name");
    out.push({ name, kind: t.kind, alias, parent: t.parentCpp ? ruleName(t.parentCpp) : null, parentCpp: t.parentCpp, size, align: t.align,
      fields: t.kind === "class" ? t.fields : null, bits: t.kind === "bitfield" ? t.bits : null, override, file, line: t.line, cpp: t.cpp });
  }
  return out;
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

// Compact encoding, one string per type, rows sorted by name (decoded lazily at runtime):
//   name|alias|parent|sizeHex|flags|body
//   name: front-coded, first char = base36 length (0-35) shared with the previous row's name, then the rest
//   alias: "" none; "=<base36 k>" alias = name.slice(k) (script names usually drop the namespace prefix); else literal
//   parent: "~<base36 index>" for a catalog entry, the engine name otherwise, "" for none
//   flags: "a" alignment 0x10, "o" override (hand-written SDK type), "b" bitfield
//   body: class "field:typeIndex36:offsetHex,..."; bitfield "bit,,bit" ("" = unnamed bit)
// Types live in a shared table T sorted by frequency so common types get short indexes.
function encode(types) {
  for (let i = 1; i < types.length; i++) if (!(types[i - 1].name < types[i].name)) throw Error("encode needs unique names in sorted order");
  const index = new Map(types.map((t, i) => [t.name, i]));
  const freq = new Map();
  for (const t of types) if (t.fields) for (const f of t.fields) freq.set(f.type, (freq.get(f.type) || 0) + 1);
  const table = [...freq.keys()].sort((a, b) => freq.get(b) - freq.get(a) || (a < b ? -1 : a > b ? 1 : 0));
  const tIndex = new Map(table.map((t, i) => [t, i]));
  let prev = "";
  const rows = types.map(t => {
    let shared = 0;
    while (shared < 35 && shared < prev.length && shared < t.name.length - 1 && prev[shared] === t.name[shared]) shared++;
    prev = t.name;
    const name = shared.toString(36) + t.name.slice(shared);
    const cut = t.alias && t.alias.length < t.name.length && t.name.length - t.alias.length < 36 && t.name.endsWith(t.alias) ? t.name.length - t.alias.length : -1;
    const alias = !t.alias ? "" : cut > 0 ? "=" + cut.toString(36) : t.alias;
    const parent = t.parent === null ? "" : index.has(t.parent) ? "~" + index.get(t.parent).toString(36) : t.parent;
    const flags = (t.align === 16 ? "a" : "") + (t.override ? "o" : "") + (t.kind === "bitfield" ? "b" : "");
    const body = t.kind === "bitfield" ? t.bits.map(b => b === null ? "" : b).join(",")
      : t.fields.map(f => f.name + ":" + tIndex.get(f.type).toString(36) + ":" + f.offset.toString(16)).join(",");
    return [name, alias, parent, t.size.toString(16), flags, body].join("|");
  });
  return { table, rows };
}

const RUNTIME = `
  const freeze = Object.freeze;
  // rtti::ERTTIType (RTTI/ERTTIType.hpp): Class = 2, BitField = 13.
  const RT = freeze({class: [2, "RT_Class"], bitfield: [13, "RT_BitField"]});
  let index = null, alias = null, children = null, N = null;
  const cache = new Map(), facades = new Map();
  // Decodes the front-coded names and the alias column once, on first lookup.
  function build() {
    if (index) return;
    const names = [], idx = new Map(), al = new Map();
    for (let i = 0, prev = ""; i < D.length; i++) {
      const row = D[i], bar = row.indexOf("|"), shared = parseInt(row[0], 36);
      if (bar < 1 || !(shared <= prev.length)) throw Error("Corrupt native class row " + i);
      prev = prev.slice(0, shared) + row.slice(1, bar);
      names.push(prev); idx.set(prev, i);
    }
    for (let i = 0; i < D.length; i++) {
      const a = aliasOf(D[i].split("|", 2)[1], names[i]);
      if (a && !idx.has(a) && !al.has(a)) al.set(a, i);
    }
    N = freeze(names); index = idx; alias = al;
  }
  function aliasOf(a, n) { return !a ? null : a[0] === "=" ? n.slice(parseInt(a.slice(1), 36)) : a; }
  function name(n) { if (typeof n !== "string") throw TypeError("Class name must be a string"); return n; }
  function find(n) { n = name(n); if (n.length > 256) return -1; build(); const i = index.has(n) ? index.get(n) : alias.get(n); return i === undefined ? -1 : i; }
  function decode(i) {
    if (cache.has(i)) return cache.get(i);
    const p = D[i].split("|");
    if (p.length !== 6) throw Error("Corrupt native class row " + i);
    const flags = p[4], bitfield = flags.includes("b");
    const parent = !p[2] ? null : p[2][0] === "~" ? N[parseInt(p[2].slice(1), 36)] : p[2];
    if (parent === undefined) throw Error("Corrupt native class row " + i);
    const info = {name: N[i], kind: bitfield ? "bitfield" : "class", alias: aliasOf(p[1], N[i]), parent, size: parseInt(p[3], 16),
      alignment: flags.includes("a") ? 16 : null, override: flags.includes("o"), IsEngine: true};
    if (bitfield) info.bits = freeze(p[5].split(",").map(b => b || null));
    else info.fields = freeze(p[5] ? p[5].split(",").map(f => {
      const q = f.split(":"), t = T[parseInt(q[1], 36)];
      if (q.length !== 3 || typeof t !== "string") throw Error("Corrupt native class row " + i);
      // "!" marks a header type whose engine name is not recoverable: type stays null, the header text is kept.
      return freeze(t[0] === "!" ? {name: q[0], type: null, headerType: t.slice(1), offset: parseInt(q[2], 16)} : {name: q[0], type: t, offset: parseInt(q[2], 16)});
    }) : []);
    const out = freeze(info);
    cache.set(i, out);
    return out;
  }
  function get(n) { const i = find(n); return i < 0 ? null : decode(i); }
  function has(n) { return find(n) >= 0; }
  function names() { build(); return N; }
  // Parent chain, nearest first; stops at the first parent outside the catalog (e.g. ISerializable).
  function chain(n) {
    const out = [];
    for (let c = get(n), guard = 0; c && guard < 256; c = c.parent ? get(c.parent) : null, guard++) out.push(c);
    return out;
  }
  // Follows catalog parents, then the hand-written bases in X (e.g. IScriptable -> ISerializable).
  function isA(n, base) {
    name(base);
    let c = get(n);
    if (!c) return false;
    for (let guard = 0; guard < 256; guard++) {
      if (c.name === base || c.alias === base) return true;
      if (!c.parent) return false;
      const p = get(c.parent);
      if (p) { c = p; continue; }
      for (let x = c.parent; x !== null; x = X[x]) {
        if (!Object.prototype.hasOwnProperty.call(X, x) || ++guard > 256) throw Error("Corrupt native class parent " + x);
        if (x === base) return true;
      }
      return false;
    }
    throw Error("Corrupt native class chain " + n);
  }
  function derived(n) {
    const c = get(n);
    if (!c) return null;
    if (!children) {
      children = new Map();
      for (const k of names()) { const p = get(k).parent; if (p) { if (!children.has(p)) children.set(p, []); children.get(p).push(k); } }
      for (const [k, v] of children) children.set(k, freeze(v));
    }
    return children.get(c.name) || freeze([]);
  }
  // Own properties after inherited ones, like CClass::GetProperties over the parent chain.
  function fields(n, inherited = true) {
    const c = get(n);
    if (!c || c.kind !== "class") return null;
    if (!inherited) return c.fields;
    return freeze(chain(n).reverse().flatMap(x => x.fields || []));
  }
  const denied = what => () => { throw Error(what + " unavailable: engine class metadata only (no process memory)"); };
  // Read-only IType-shaped view for an engine type. Sizes and offsets are informative (RED4EXT_ASSERT_SIZE and header
  // comments of the SDK build); nothing here touches an engine instance.
  function TypeOf(n) {
    const c = get(n);
    if (!c) return null;
    if (facades.has(c.name)) return facades.get(c.name);
    const rt = RT[c.kind];
    const prop = f => freeze({name: f.name, typeName: f.type, valueOffset: f.offset, IsEngine: true,
      GetType: () => f.type, GetValue: denied("Engine property GetValue"), SetValue: denied("Engine property SetValue"), GetValuePtr: denied("Engine property GetValuePtr")});
    const view = {name: c.name, alias: c.alias, IsEngine: true, actualSize: c.size, kind: c.kind,
      GetName: () => c.name, GetType: () => rt[0], GetTypeName: () => rt[1], GetComputedName: () => "script_ref:" + c.name,
      GetSize: () => c.size, GetAlignment: () => c.alignment,
      Construct: denied("Engine type Construct"), Destruct: denied("Engine type Destruct"), FromString: denied("Engine type FromString"), Unserialize: denied("Engine type Unserialize")};
    if (c.kind === "class") {
      let props = null;
      const list = () => props ??= freeze(fields(c.name).map(prop));
      Object.assign(view, {
        parent: c.parent,
        GetParent: () => c.parent ? TypeOf(c.parent) : null,
        IsA: x => { const t = typeof x === "string" ? x : x && typeof x === "object" && typeof x.name === "string" ? x.name : null; return t !== null && isA(c.name, t); },
        GetProperty: k => { if (typeof k !== "string") return null; const l = list(); for (let i = l.length - 1; i >= 0; i--) if (l[i].name === k) return l[i]; return null; },
        GetProperties: () => list(),
        CreateInstance: denied("Engine class CreateInstance"), ConstructCls: denied("Engine class ConstructCls"), DestructCls: denied("Engine class DestructCls")});
    } else {
      Object.assign(view, {bitNames: c.bits,
        GetBitName: i => Number.isInteger(i) && i >= 0 && i < c.bits.length ? c.bits[i] : null,
        GetBitByName: k => { const i = typeof k === "string" ? c.bits.indexOf(k) : -1; return i < 0 ? null : i; }});
    }
    const out = freeze(view);
    facades.set(c.name, out);
    return out;
  }
  return freeze({count: D.length, get, has, names, chain: n => freeze(chain(n)), isA, derived, fields, TypeOf, types: () => T, source: S});`;

function generate(sdkRoot) {
  const root = path.join(sdkRoot, ...GENERATED);
  if (!fs.existsSync(root)) throw Error("Generated headers not found: " + root);
  const files = walk(root);
  const types = [], refs = [];
  let skipped = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(sdkRoot, file).split(path.sep).join("/");
    if (/\benum\s+class\b/.test(text)) {
      if (/^\s*struct\s+[A-Za-z_]/m.test(text)) fail(rel, 1, "header mixes an enum with a struct");
      skipped++;
      continue;
    }
    const found = parseHeader(text, rel, refs);
    if (found.length !== 1) fail(rel, 1, "expected exactly one type, found " + found.length);
    types.push(found[0]);
  }
  types.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (let i = 1; i < types.length; i++) if (types[i].name === types[i - 1].name) throw Error("duplicate engine type " + types[i].name + " in " + types[i - 1].file + " and " + types[i].file);
  const byCpp = new Map(types.map(t => [t.cpp, t]));
  // Cross-check: a referenced C++ name that is a catalog type must map to the same engine name by the rule.
  for (const r of refs) { const t = byCpp.get(r.cpp); if (t && t.name !== r.name) fail(r.file, r.line, "reference " + r.cpp + " resolves to " + t.name + ", rule gives " + r.name); }
  for (const t of types) if (t.parentCpp) { const p = byCpp.get(t.parentCpp); if (p && p.name !== t.parent) fail(t.file, t.line, "parent " + t.parentCpp + " resolves to " + p.name); }
  const names = new Set(types.map(t => t.name));
  for (const t of types) if (t.parent && !names.has(t.parent) && !Object.prototype.hasOwnProperty.call(EXTERNAL_BASES, t.parent)) fail(t.file, t.line, "parent " + t.parent + " is neither generated nor a known hand-written base");
  for (const k of Object.keys(EXTERNAL_BASES)) if (names.has(k)) throw Error("hand-written base " + k + " is also a generated type");
  const external = [...new Set(refs.map(r => r.name).concat(types.map(t => t.parent).filter(Boolean)).filter(n => !names.has(n)))].sort();
  const { table, rows } = encode(types);
  const commit = readCommit(sdkRoot);
  const fields = types.reduce((n, t) => n + (t.fields ? t.fields.length : 0), 0);
  const bitfields = types.filter(t => t.kind === "bitfield").length;
  const source = { sdk: "RED4ext.SDK", license: "MIT", commit, headers: files.length - skipped, generator: "tools/gen-native-classes.cjs" };
  const text = "// Generated by tools/gen-native-classes.cjs from RED4ext.SDK (MIT, see docs/UPSTREAM-RED4ext-LICENSE.txt). Do not edit.\n" +
    "// Upstream commit: " + (commit || "unknown") + ". Engine metadata only: sizes and offsets are informative.\n" +
    "const RED4extMPNativeClasses = (() => {\n  const S = Object.freeze(" + JSON.stringify(source) + ");\n" +
    "  const T = Object.freeze(" + JSON.stringify(table) + ");\n  const X = Object.freeze(" + JSON.stringify(EXTERNAL_BASES) + ");\n  const D = [\n" + rows.map(r => JSON.stringify(r)).join(",\n") + "\n  ];" + RUNTIME + "\n})();\n";
  return { text, stats: { types: types.length, classes: types.length - bitfields, bitfields, fields, typeNames: table.length,
    headers: files.length, enumHeaders: skipped, overrides: types.filter(t => t.override).length, external, bytes: Buffer.byteLength(text), commit } };
}

function main(argv) {
  const args = argv.slice();
  let out = path.join(__dirname, "..", "src", "native-classes.js"), sdk = null;
  while (args.length) {
    const a = args.shift();
    if (a === "--out") { out = args.shift(); if (!out) throw Error("--out needs a path"); }
    else if (!sdk) sdk = a;
    else throw Error("unexpected argument " + a);
  }
  if (!sdk) throw Error("usage: node tools/gen-native-classes.cjs <path-to-RED4ext.SDK> [--out src/native-classes.js]");
  const { text, stats } = generate(path.resolve(sdk));
  if (stats.types + stats.enumHeaders !== stats.headers) {
    console.error("Inventory mismatch: " + stats.types + " types + " + stats.enumHeaders + " enum headers vs " + stats.headers + " headers");
    return 1;
  }
  writeAtomic(path.resolve(out), text);
  console.log("types=" + stats.types + " classes=" + stats.classes + " bitfields=" + stats.bitfields + " fields=" + stats.fields +
    " typeNames=" + stats.typeNames + " overrides=" + stats.overrides + " external=" + stats.external.length + " headers=" + stats.headers +
    " enumHeaders=" + stats.enumHeaders + " bytes=" + stats.bytes + " commit=" + (stats.commit || "unknown"));
  return 0;
}

module.exports = { parseHeader, convertType, generate, encode, main, EXTERNAL_BASES };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
