// Loader configuration: port of RED4ext src/dll/Config.cpp (version 0 schema) parsed from a TOML subset.
// Upstream reads <game>/red4ext/config.ini (TOML); RED4ext-MP reads data/red4ext_mp/config.toml on the server only.
// client-entry.js loads no config file (no file is packaged for the client): the client uses defaults().
function createLoaderConfig() {
  const maxInputBytes = 65536, maxKeys = 512, maxStringChars = 4096, maxArrayItems = 256;
  const latestVersion = 0;
  // spdlog::level::from_str accepts the canonical names plus "warn" and "err".
  const levelNames = ["trace", "debug", "info", "warning", "error", "critical", "off"];
  const levelAliases = {warn: "warning", err: "error"};
  const canonicalLevel = v => typeof v !== "string" ? null : levelNames.includes(v) ? v : (Object.prototype.hasOwnProperty.call(levelAliases, v) ? levelAliases[v] : null);
  const validPluginId = v => typeof v === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(v);
  const utf8Length = s => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3; } return n; };
  const table = () => Object.create(null);
  const isTable = v => v !== null && typeof v === "object" && !Array.isArray(v);

  function parseToml(text) {
    if (typeof text !== "string") throw Error("config.toml:0: input must be a string");
    if (utf8Length(text) > maxInputBytes) throw Error("config.toml:0: file exceeds " + maxInputBytes + " bytes");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const root = table();
    let pos = 0, line = 1, current = root, keys = 0;
    const fail = message => { throw Error("config.toml:" + line + ": " + message); };
    const peek = (o = 0) => text[pos + o];
    const eof = () => pos >= text.length;
    const skipSpaces = () => { while (peek() === " " || peek() === "\t") pos++; };
    const skipComment = () => {
      if (peek() !== "#") return;
      while (!eof() && peek() !== "\n") { const c = text.charCodeAt(pos); if ((c < 0x20 && c !== 9 && c !== 13) || c === 0x7f) fail("control character in comment"); pos++; }
    };
    const newline = () => {
      if (peek() === "\r" && peek(1) === "\n") pos++;
      else if (peek() === "\r") fail("bare carriage return");
      if (peek() !== "\n") fail("expected end of line");
      pos++; line++;
    };
    const endOfLine = () => { skipSpaces(); skipComment(); if (!eof()) newline(); };
    function basicString() {
      if (text.startsWith('"""', pos)) fail("multi-line strings are not supported");
      pos++; let out = "";
      for (;;) {
        if (eof() || peek() === "\n" || peek() === "\r") fail("unterminated string");
        const ch = text[pos++];
        if (ch === '"') break;
        if (ch === "\\") {
          const e = text[pos++];
          const simple = {b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\"};
          if (Object.prototype.hasOwnProperty.call(simple, e)) out += simple[e];
          else if (e === "u" || e === "U") {
            const len = e === "u" ? 4 : 8, hex = text.slice(pos, pos + len);
            if (!new RegExp("^[0-9A-Fa-f]{" + len + "}$").test(hex)) fail("invalid unicode escape");
            const cp = parseInt(hex, 16);
            if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail("invalid unicode scalar value");
            out += String.fromCodePoint(cp); pos += len;
          } else fail("invalid escape sequence \\" + (e === undefined ? "" : e));
        } else {
          const c = ch.charCodeAt(0);
          if ((c < 0x20 && c !== 9) || c === 0x7f) fail("control character in string");
          out += ch;
        }
        if (out.length > maxStringChars) fail("string too long");
      }
      return out;
    }
    function literalString() {
      if (text.startsWith("'''", pos)) fail("multi-line strings are not supported");
      const end = text.indexOf("'", pos + 1), nl = text.indexOf("\n", pos + 1);
      if (end < 0 || (nl >= 0 && nl < end)) fail("unterminated string");
      const out = text.slice(pos + 1, end);
      if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(out)) fail("control character in string");
      if (out.length > maxStringChars) fail("string too long");
      pos = end + 1; return out;
    }
    function key() {
      skipSpaces();
      const parts = [];
      for (;;) {
        let part;
        if (peek() === '"') part = basicString();
        else if (peek() === "'") part = literalString();
        else {
          const m = /^[A-Za-z0-9_-]+/.exec(text.slice(pos, pos + 128));
          if (!m) fail("expected a key");
          part = m[0]; pos += part.length;
        }
        if (part.length > 128) fail("key too long");
        parts.push(part); skipSpaces();
        if (peek() !== ".") return parts;
        pos++; skipSpaces();
      }
    }
    function scalar() {
      const c = peek();
      if (c === '"') return basicString();
      if (c === "'") return literalString();
      if (c === "{") fail("inline tables are not supported");
      if (c === "[") return array();
      const m = /^[^\s,\]#]+/.exec(text.slice(pos, pos + 64));
      if (!m) fail("expected a value");
      const word = m[0];
      if (word === "true" || word === "false") { pos += word.length; return word === "true"; }
      if (/^[+-]?(0|[1-9](_?[0-9])*)$/.test(word)) {
        const n = Number(word.replace(/_/g, ""));
        if (!Number.isSafeInteger(n)) fail("integer out of range");
        pos += word.length; return Object.is(n, -0) ? 0 : n;
      }
      if (/^[+-]?0[xob]/.test(word)) fail("hexadecimal, octal and binary integers are not supported");
      if (/^[+-]?[0-9_]+$/.test(word)) fail("invalid integer '" + word.slice(0, 32) + "'");
      if (/^[+-]?(\d|inf|nan)/.test(word)) fail("floats and dates are not supported");
      fail("invalid value '" + word.slice(0, 32) + "'");
    }
    function arrayGap() {
      for (;;) {
        skipSpaces();
        if (peek() === "#") skipComment();
        if (peek() === "\n" || peek() === "\r") { newline(); continue; }
        return;
      }
    }
    function array() {
      pos++; const out = [];
      for (;;) {
        arrayGap();
        if (eof()) fail("unterminated array");
        if (peek() === "]") { pos++; return out; }
        if (peek() === "[") fail("nested arrays are not supported");
        const v = scalar();
        if (out.length >= maxArrayItems) fail("array too long");
        out.push(v);
        arrayGap();
        if (peek() === ",") { pos++; continue; }
        if (peek() === "]") { pos++; return out; }
        fail("expected ',' or ']' in array");
      }
    }
    // TOML 1.0 "define a table only once": every table remembers how it was created.
    // header = [a.b] explicitly; implicit = parent created by a header; dotted = created by a dotted key.
    // A header may not re-open a header or dotted table; a dotted key may not extend a header/implicit table.
    const kinds = new Map([[root, "root"]]);
    function header(parts) {
      let t = root;
      parts.forEach((p, i) => {
        const lastPart = i === parts.length - 1;
        if (!(p in t)) { t[p] = table(); kinds.set(t[p], lastPart ? "header" : "implicit"); }
        else if (!isTable(t[p])) fail("key '" + p + "' is not a table");
        else if (lastPart) {
          const k = kinds.get(t[p]);
          if (k === "header") fail("table [" + parts.join(".") + "] defined twice");
          if (k === "dotted") fail("table [" + parts.join(".") + "] was already defined by dotted keys");
          kinds.set(t[p], "header");
        }
        t = t[p];
      });
      return t;
    }
    function dotted(parts, from) {
      let t = from;
      for (const p of parts) {
        if (!(p in t)) { t[p] = table(); kinds.set(t[p], "dotted"); }
        else if (!isTable(t[p])) fail("key '" + p + "' is not a table");
        else if (kinds.get(t[p]) !== "dotted") fail("dotted key '" + parts.join(".") + "' extends a table defined by a header");
        t = t[p];
      }
      return t;
    }
    while (!eof()) {
      skipSpaces();
      if (peek() === "#" || peek() === "\n" || peek() === "\r" || eof()) { endOfLine(); continue; }
      if (peek() === "[") {
        if (peek(1) === "[") fail("arrays of tables are not supported");
        pos++;
        const parts = key();
        if (peek() !== "]") fail("expected ']' after table name");
        pos++;
        current = header(parts);
        if (++keys > maxKeys) fail("too many keys (limit " + maxKeys + ")");
        endOfLine(); continue;
      }
      const parts = key();
      if (peek() !== "=") fail("expected '=' after key");
      pos++; skipSpaces();
      if (eof() || peek() === "\n" || peek() === "\r" || peek() === "#") fail("missing value");
      const value = scalar();
      const target = dotted(parts.slice(0, -1), current), last = parts[parts.length - 1];
      if (last in target) fail("duplicate key '" + parts.join(".") + "'");
      if (++keys > maxKeys) fail("too many keys (limit " + maxKeys + ")");
      target[last] = value;
      endOfLine();
    }
    return root;
  }

  function freezeConfig(c) {
    return Object.freeze({version: c.version,
      logging: Object.freeze({...c.logging}),
      plugins: Object.freeze({enabled: c.plugins.enabled, ignored: Object.freeze([...c.plugins.ignored])}),
      dev: Object.freeze({...c.dev})});
  }
  // Defaults from Config.hpp: level=info, flushOn=info, maxFiles=5, maxFileSize=10 (MB), enabled=true, console=false.
  const defaults = () => freezeConfig({version: latestVersion,
    logging: {level: "info", flush_on: "info", max_files: 5, max_file_size: 10},
    plugins: {enabled: true, ignored: []},
    dev: {console: false, wait_for_debugger: false}});

  const schema = {logging: ["level", "flush_on", "max_files", "max_file_size"], plugins: ["enabled", "ignored"], dev: ["console", "wait_for_debugger"]};

  function validate(obj, warn) {
    const say = typeof warn === "function" ? m => { try { warn(m); } catch (_) {} } : () => {};
    const base = defaults();
    const out = {version: base.version, logging: {...base.logging}, plugins: {enabled: base.plugins.enabled, ignored: []}, dev: {...base.dev}};
    if (!isTable(obj)) { say("config.toml: conținut invalid; se folosesc valorile implicite"); return freezeConfig(out); }
    // Upstream refuses a file without version or with an unsupported version (message box and exit).
    // A resource cannot terminate the host, so the whole file is ignored and defaults are used.
    if (!("version" in obj)) { say("config.toml: lipsește cheia 'version'; fișierul este ignorat și se folosesc valorile implicite"); return freezeConfig(out); }
    if (!Number.isSafeInteger(obj.version) || obj.version < 0 || obj.version !== latestVersion) {
      say("config.toml: versiunea '" + String(obj.version) + "' nu este suportată (min 0, max " + latestVersion + "); se folosesc valorile implicite");
      return freezeConfig(out);
    }
    for (const k of Object.keys(obj)) {
      if (k === "version") continue;
      if (!Object.prototype.hasOwnProperty.call(schema, k)) { say("config.toml: cheie necunoscută '" + k + "' ignorată"); continue; }
      if (!isTable(obj[k])) { say("config.toml: '" + k + "' trebuie să fie un tabel; se folosesc valorile implicite"); continue; }
      for (const sub of Object.keys(obj[k])) if (!schema[k].includes(sub)) say("config.toml: cheie necunoscută '" + k + "." + sub + "' ignorată");
    }
    const get = (t, k) => isTable(obj[t]) && k in obj[t] ? {has: true, value: obj[t][k]} : {has: false};
    const reject = (name, value, why) => say("config.toml: valoare invalidă pentru '" + name + "' (" + JSON.stringify(value) + "): " + why + "; se păstrează valoarea implicită");
    const bool = (t, k, target) => { const r = get(t, k); if (!r.has) return; if (typeof r.value === "boolean") target[k] = r.value; else reject(t + "." + k, r.value, "se așteaptă boolean"); };
    let r = get("logging", "level");
    // Upstream: empty -> unchanged; unknown name parses as "off" and is rejected unless literally "off".
    if (r.has && r.value !== "") { const lv = canonicalLevel(r.value); if (lv) out.logging.level = lv; else reject("logging.level", r.value, "nivel necunoscut (trace, debug, info, warn/warning, err/error, critical, off)"); }
    r = get("logging", "flush_on");
    if (r.has && r.value !== "") { const lv = canonicalLevel(r.value); if (lv && lv !== "off") out.logging.flush_on = lv; else reject("logging.flush_on", r.value, lv === "off" ? "golirea nu poate fi dezactivată" : "nivel necunoscut"); }
    for (const [k, max] of [["max_files", 10000], ["max_file_size", 4096]]) {
      r = get("logging", k);
      if (!r.has) continue;
      if (Number.isSafeInteger(r.value) && r.value >= 1 && r.value <= max) out.logging[k] = r.value;
      else reject("logging." + k, r.value, "se așteaptă un întreg între 1 și " + max);
    }
    bool("plugins", "enabled", out.plugins);
    r = get("plugins", "ignored");
    if (r.has) {
      if (!Array.isArray(r.value)) reject("plugins.ignored", r.value, "se așteaptă o listă de ID-uri");
      else for (const id of r.value) {
        if (!validPluginId(id)) say("config.toml: ID de plugin invalid în 'plugins.ignored': " + JSON.stringify(id) + " (ignorat)");
        else if (!out.plugins.ignored.includes(id)) out.plugins.ignored.push(id);
      }
    }
    bool("dev", "console", out.dev);
    bool("dev", "wait_for_debugger", out.dev);
    return freezeConfig(out);
  }

  const quote = s => { let o = ""; for (const ch of JSON.stringify(String(s))) { const c = ch.codePointAt(0); o += (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ? "\\u" + c.toString(16).padStart(4, "0") : ch; } return o; };
  // Same table/key order as Config::Save; spdlog writes level names via to_string_view ("warning", "error").
  function serialize(cfg) {
    const c = validate(JSON.parse(JSON.stringify(cfg)), null);
    return ["# Configurația RED4ext-MP. Vezi documentația proiectului (configurarea loaderului) pentru toate opțiunile.",
      "version = " + c.version, "",
      "[logging]", "level = " + quote(c.logging.level), "flush_on = " + quote(c.logging.flush_on),
      "max_files = " + c.logging.max_files, "max_file_size = " + c.logging.max_file_size, "",
      "[plugins]", "enabled = " + c.plugins.enabled, "ignored = [" + c.plugins.ignored.map(quote).join(", ") + "]", "",
      "[dev]", "console = " + c.dev.console, "wait_for_debugger = " + c.dev.wait_for_debugger, ""].join("\n");
  }

  function load({read, write = null, warn = null} = {}) {
    const say = typeof warn === "function" ? m => { try { warn(m); } catch (_) {} } : () => {};
    if (typeof read !== "function") throw Error("Config reader required");
    let text;
    try { text = read(); }
    catch (e) { say("config.toml: citirea a eșuat (" + (e && e.message || String(e)) + "); se folosesc valorile implicite"); return defaults(); }
    if (text === undefined || text === null) {
      // Config::Config saves the default file when it does not exist.
      if (typeof write === "function") {
        try { write(serialize(defaults())); }
        catch (e) { say("config.toml: salvarea fișierului implicit a eșuat (" + (e && e.message || String(e)) + ")"); }
      }
      return defaults();
    }
    let parsed;
    try { parsed = parseToml(text); }
    catch (e) { say(e.message + "; se folosesc valorile implicite"); return defaults(); }
    return validate(parsed, say);
  }

  // Equivalent of the "Using the following configuration:" lines in App.cpp.
  function describe(cfg) {
    const c = validate(JSON.parse(JSON.stringify(cfg)), null);
    return Object.freeze(["Using the following configuration:", "  version: " + c.version, "  dev.console: " + c.dev.console,
      "  logging.level: " + c.logging.level, "  logging.flush_on: " + c.logging.flush_on,
      "  logging.max_files: " + c.logging.max_files, "  logging.max_file_size: " + c.logging.max_file_size + " MB",
      "  plugins.enabled: " + c.plugins.enabled,
      "  plugins.ignored: " + (c.plugins.ignored.length ? "[ " + c.plugins.ignored.join(", ") + " ]" : "[]")]);
  }

  return Object.freeze({parseToml, defaults, validate, load, serialize, describe, levelNames: Object.freeze([...levelNames]), canonicalLevel});
}

const RED4EXT_MP_LOADER_LOG_STEM = "red4ext_mp.loader";
// Upstream Paths.cpp resolves <game>/red4ext/{logs,config.ini}. CyberMP has no game install path:
// the server uses a data directory (injected node path module). The client branch returns virtual names only
// (used by createPluginLogs for console-only sinks); the shipped client-entry.js reads and writes no file.
function createLoaderPaths({side, path = null, root = "data/red4ext_mp", resourceName = null} = {}) {
  if (side !== "server" && side !== "client") throw Error("Invalid side");
  const validId = v => typeof v === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(v);
  const validStamp = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(v);
  // The loader stem contains '.', which no plugin id can, so a plugin named "red4ext_mp" never shares
  // (or, on case-insensitive file systems, case-folds onto) the loader's log file.
  const fileName = (id, stamp, loader = false) => {
    if (loader ? id !== RED4EXT_MP_LOADER_LOG_STEM : !validId(id)) throw Error("Invalid log id");
    if (!validStamp(stamp)) throw Error("Invalid log timestamp");
    return id + "-" + stamp + ".log";
  };
  if (side === "server") {
    if (!path || typeof path.join !== "function" || typeof path.resolve !== "function") throw Error("Server paths require the path module");
    if (typeof root !== "string" || !root) throw Error("Invalid root directory");
    const base = path.resolve(root), logs = path.join(base, "logs");
    return Object.freeze({side, root: base, logs, crash: path.join(base, "crash"), config: path.join(base, "config.toml"),
      pluginLog: (id, stamp) => path.join(logs, fileName(id, stamp)),
      loaderLog: stamp => path.join(logs, fileName(RED4EXT_MP_LOADER_LOG_STEM, stamp, true))});
  }
  if (resourceName !== null && (typeof resourceName !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(resourceName))) throw Error("Invalid resource name");
  // Client: virtual names only; there is no documented client filesystem for logs or crash reports.
  return Object.freeze({side, root: resourceName, logs: null, crash: null, config: "config.toml",
    pluginLog: (id, stamp) => fileName(id, stamp), loaderLog: stamp => fileName(RED4EXT_MP_LOADER_LOG_STEM, stamp, true)});
}
