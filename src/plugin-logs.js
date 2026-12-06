// Per-plugin log sinks: port of RED4ext LoggerSystem (lazy logger per plugin, RotateLogs) and
// Utils::CreateLogger (rotating_file_sink_mt(file, max_file_size MB, max_files, rotate_on_open=true),
// level and flush_on from config, pattern "[%Y-%m-%d %H:%M:%S.%e] [%^%-8l%$] [%6t] [%n] %v").
// Files are server-only through injected fs/path; the client has no documented filesystem and logs to console.
// Requires src/loader-config.js (RED4EXT_MP_LOADER_LOG_STEM) earlier in the same bundle.
const RED4EXT_MP_LOG_LEVELS = Object.freeze(["trace", "debug", "info", "warn", "error", "critical", "off"]);
function red4extLogLevelIndex(name) {
  // Accepts sink names (warn) and spdlog names (warning, err) as spdlog::level::from_str does.
  const n = name === "warning" ? "warn" : name === "err" ? "error" : name;
  const i = typeof n === "string" ? RED4EXT_MP_LOG_LEVELS.indexOf(n) : -1;
  return i;
}

function createPluginLogs({side, config, console: out, fs = null, path = null, paths, now = () => Date.now()} = {}) {
  if (side !== "server" && side !== "client") throw Error("Invalid side");
  if (!out || typeof out !== "object") throw Error("Console required");
  if (!config || !config.logging) throw Error("Config required");
  if (typeof now !== "function") throw Error("Invalid clock");
  const fileNames = ["trace", "debug", "info", "warning", "error", "critical", "off"]; // spdlog level_string_views
  const maxLineChars = 8192, maxBufferBytes = 65536;
  const useFiles = side === "server" && !!fs && !!path && !!paths && typeof paths.logs === "string";
  let level = red4extLogLevelIndex(config.logging.level);
  if (level < 0) throw Error("Invalid log level: " + config.logging.level);
  let flushOn = red4extLogLevelIndex(config.logging.flush_on);
  if (flushOn < 0 || flushOn === 6) flushOn = 2;
  const maxFiles = Number.isSafeInteger(config.logging.max_files) && config.logging.max_files >= 1 ? config.logging.max_files : 5;
  const maxBytes = (Number.isSafeInteger(config.logging.max_file_size) && config.logging.max_file_size >= 1 ? config.logging.max_file_size : 10) * 1024 * 1024;
  const counters = Object.fromEntries(RED4EXT_MP_LOG_LEVELS.slice(0, 6).map(l => [l, 0]));
  let dropped = 0, fileErrors = 0, closed = false, dirReady = false;
  const sinks = new Map();
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  // Utils::FormatCurrentTimestamp uses local time: YYYY-MM-DD-HH-MM-SS.
  const stampOf = t => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "-" + pad(d.getHours()) + "-" + pad(d.getMinutes()) + "-" + pad(d.getSeconds()); };
  const lineTime = t => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3); };
  const utf8Length = s => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3; } return n; };
  const sanitize = text => { let s = String(text).replace(/\r/g, ""); if (s.length > maxLineChars) s = s.slice(0, maxLineChars); return s; };
  // One record per file line: a message cannot start a line that looks like another plugin's or the loader's entry
  // (plugins often log player text). Line breaks are escaped in the file only; the console keeps the raw text.
  const fileLine = s => s.replace(/\n/g, "\\n").replace(/[\u000b\u000c\u0085\u2028\u2029]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  const exists = file => { try { fs.lstatSync(file); return true; } catch (e) { if (e && e.code === "ENOENT") return false; throw e; } };
  // spdlog rotating_file_sink::calc_filename: "name.log" -> "name.<i>.log".
  const rotated = (file, i) => i === 0 ? file : file.replace(/\.log$/, "." + i + ".log");

  function makeSink(id, stem, isLoader) {
    const prefix = "[RED4ext-MP/" + side + "/" + id + "] ";
    let file = null, size = 0, buffer = [], bufferBytes = 0, disabled = !useFiles;
    function fail(error) {
      if (disabled) return;
      disabled = true; buffer = []; bufferBytes = 0; fileErrors++;
      // spdlog error handler equivalent: report once, keep console output.
      try { out.error(prefix + "Ieșirea în fișierul de log a fost dezactivată: " + (error && error.message || String(error))); } catch (_) {}
    }
    function open() {
      if (!dirReady) { fs.mkdirSync(paths.logs, {recursive: true, mode: 0o700}); dirReady = true; }
      file = isLoader ? paths.loaderLog(stampOf(now())) : paths.pluginLog(stem, stampOf(now()));
      if (path.dirname(path.resolve(file)) !== path.resolve(paths.logs)) throw Error("Log file outside logs directory");
      size = 0;
      if (exists(file)) {
        const st = fs.lstatSync(file);
        if (!st.isFile()) throw Error("Log path is not a regular file");
        size = st.size;
        if (size > 0) { rotate(); size = 0; } // rotate_on_open = true
      }
    }
    function rotate() {
      // rotating_file_sink::rotate_: shift name.(i-1) -> name.i for i = max_files..1, oldest is replaced.
      for (let i = maxFiles; i > 0; i--) {
        const src = rotated(file, i - 1);
        if (!exists(src)) continue;
        const target = rotated(file, i);
        try { fs.renameSync(src, target); }
        catch (e) { throw Error("rotating_file_sink: failed renaming " + src + " to " + target + ": " + (e && e.message || e)); }
      }
    }
    function flush() {
      if (disabled || !buffer.length) return;
      const data = buffer.join(""); buffer = []; bufferBytes = 0;
      try { fs.appendFileSync(file, data, {encoding: "utf8", mode: 0o600}); } catch (e) { fail(e); }
    }
    function writeFile(lv, text, t) {
      if (disabled) return;
      try {
        if (file === null) open();
        // Upstream names the loader logger "RED4ext"; uppercase can never be a plugin id.
        const formatted = "[" + lineTime(t) + "] [" + fileNames[lv].padEnd(8) + "] [" + (isLoader ? "RED4ext-MP" : id) + "] " + fileLine(text) + "\n";
        const bytes = utf8Length(formatted);
        if (size + bytes > maxBytes) {
          flush(); if (disabled) return;
          if (exists(file) && fs.lstatSync(file).size > 0) { rotate(); size = 0; }
        }
        buffer.push(formatted); bufferBytes += bytes; size += bytes;
        if (lv >= flushOn || bufferBytes >= maxBufferBytes) flush();
      } catch (e) { fail(e); }
    }
    function log(levelName, text) {
      const lv = red4extLogLevelIndex(levelName);
      if (lv < 0 || lv > 5) throw Error("Invalid log level: " + levelName);
      // Console and file obey the same level, like upstream's sinks on one spdlog logger.
      if (lv < level) { dropped++; return false; }
      const line = sanitize(text), t = now();
      counters[RED4EXT_MP_LOG_LEVELS[lv]]++;
      const method = lv <= 1 ? "debug" : lv === 2 ? "info" : lv === 3 ? "warn" : "error";
      const tag = lv === 0 ? "[trace] " : lv === 5 ? "[critical] " : "";
      try { (typeof out[method] === "function" ? out[method] : out.log).call(out, prefix + tag + line); } catch (_) {}
      if (!closed) writeFile(lv, line, t);
      return true;
    }
    return {api: Object.freeze({log}), flush, get fileName() { return file && path ? path.basename(file) : null; }, get fileEnabled() { return !disabled; }};
  }

  const get = id => { let s = sinks.get(id); if (!s) sinks.set(id, s = makeSink(id, id, false)); return s; };
  const loaderSink = makeSink("loader", RED4EXT_MP_LOADER_LOG_STEM, true);

  function forPlugin(id) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw Error("Invalid plugin id");
    return get(id).api;
  }
  function setLevel(name) {
    const i = red4extLogLevelIndex(name);
    if (i < 0) throw Error("Invalid log level: " + name);
    level = i; return RED4EXT_MP_LOG_LEVELS[i];
  }
  function flushAll() { for (const s of sinks.values()) s.flush(); loaderSink.flush(); }
  function close() { flushAll(); closed = true; }
  // LoggerSystem::RotateLogs: per stem keep the newest max_files logs (name order, timestamps sort
  // chronologically), delete the rest. Unlike upstream, files of unknown stems are never removed.
  function rotateAll(ids = []) {
    if (!useFiles) return 0;
    if (!Array.isArray(ids)) throw Error("Invalid plugin list");
    let entries;
    try { entries = fs.readdirSync(paths.logs); } catch (_) { return 0; } // upstream: ignore and retry next time
    const stems = new Set([RED4EXT_MP_LOADER_LOG_STEM]);
    for (const id of ids) if (typeof id === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(id)) stems.add(id);
    const open = new Set([...sinks.values(), loaderSink].map(s => s.fileName).filter(Boolean));
    let removed = 0;
    for (const stem of stems) {
      const pattern = new RegExp("^" + stem.replace(/[-.]/g, "\\$&") + "-\\d{4}-\\d{2}-\\d{2}-\\d{2}-\\d{2}-\\d{2}(\\.\\d{1,5})?\\.log$");
      const logs = [];
      for (const name of entries) {
        if (typeof name !== "string" || !pattern.test(name)) continue;
        const full = path.join(paths.logs, name);
        try { if (fs.lstatSync(full).isFile()) logs.push(name); } catch (_) {}
      }
      logs.sort((a, b) => a < b ? 1 : a > b ? -1 : 0);
      for (let i = maxFiles; i < logs.length; i++) {
        if (open.has(logs[i])) continue;
        try { fs.unlinkSync(path.join(paths.logs, logs[i])); removed++; } catch (_) {}
      }
    }
    return removed;
  }
  function counts() {
    const files = {};
    if (loaderSink.fileName) files["(loader)"] = loaderSink.fileName;
    for (const [id, s] of sinks) if (s.fileName) files[id] = s.fileName;
    return Object.freeze({...counters, dropped, fileErrors, level: RED4EXT_MP_LOG_LEVELS[level], files: Object.freeze(files), fileOutput: useFiles});
  }

  return Object.freeze({forPlugin, loader: loaderSink.api, levels: RED4EXT_MP_LOG_LEVELS, setLevel, flushAll, close, rotateAll, counts,
    get level() { return RED4EXT_MP_LOG_LEVELS[level]; }});
}

// dev.console: upstream allocates a local Windows console and adds a stdout sink to the same logger (so the
// console obeys the level exactly like the file). CyberMP always has a console and plugin output already goes
// there through the level filter, so only the 'red4ext' command is added, via documented mp.commands:
// server cb(player,args) https://docs.cyber.mp/reference/server/api/global/mpcommands/
// client cb(id,args)     https://docs.cyber.mp/reference/client/api/global/mpcommands/
// The server callback is invoked by connected players, not by the operator, so on the server the command is
// read-only (no runtime level change) and every accepted invocation is logged with the player id at warn level.
// Per-player rate limit (same window as the bridge: 5 calls/s): excess calls are ignored, counted, and reported in
// one summary line when that player's window rolls over (or at dispose), not with one synchronous flush each.
function createDevConsole({commands, sinks, describe, getDiagnostics, side, config, console: out, now = () => Date.now()} = {}) {
  if (side !== "server" && side !== "client") throw Error("Invalid side");
  if (typeof now !== "function") throw Error("Invalid clock");
  if (!sinks || typeof sinks.loader?.log !== "function") throw Error("Sinks required");
  if (!config || !config.dev) throw Error("Config required");
  const print = line => { try { (out && typeof out.info === "function" ? out.info : (out && out.log) || (() => {})).call(out, "[RED4ext-MP/" + side + "/console] " + line); } catch (_) {} };
  if (config.dev.wait_for_debugger) sinks.loader.log("warn", "dev.wait_for_debugger nu este suportat pe CyberMP: nu există API documentat pentru depanator");
  if (!config.dev.console) return () => {};
  const readOnly = side === "server";
  const usage = readOnly ? "Utilizare: red4ext status | plugins | incompatible | loglevel | config"
    : "Utilizare: red4ext status | plugins | incompatible | loglevel [nivel] | config";
  const diag = () => { if (typeof getDiagnostics !== "function") throw Error("diagnosticul nu este disponibil"); return getDiagnostics() || {}; };
  function run(args) {
    const list = Array.isArray(args) ? args.map(String) : typeof args === "string" ? args.trim().split(/\s+/).filter(Boolean) : [];
    const [sub, arg] = list;
    if (sub === "status") {
      const d = diag(), c = sinks.counts();
      print("parte=" + side + " versiune=" + (d.version ?? "?") + " pornit=" + !!d.started + " oprit=" + !!d.stopped + " pluginuri=" + (Array.isArray(d.plugins) ? d.plugins.length : 0) + " erori=" + (Array.isArray(d.errors) ? d.errors.length : 0));
      print("log: nivel=" + c.level + " fișiere=" + c.fileOutput + " filtrate=" + c.dropped + " erori_fișier=" + c.fileErrors);
    } else if (sub === "plugins") {
      const p = Array.isArray(diag().plugins) ? diag().plugins : [];
      if (!p.length) print("Niciun plugin încărcat");
      for (const e of p) print(String(e.id) + " " + String(e.version) + " [" + String(e.state) + "]");
    } else if (sub === "incompatible") {
      const d = diag(), items = Array.isArray(d.incompatible) ? d.incompatible : Array.isArray(d.errors) ? d.errors : [];
      if (!items.length) print("Niciun plugin incompatibil sau eșuat");
      for (const e of items) print(typeof e === "object" && e ? String(e.plugin ?? e.id) + " (" + String(e.phase ?? e.reason ?? "?") + "): " + String(e.message ?? "") : String(e));
    } else if (sub === "loglevel") {
      if (arg === undefined) print("Nivel curent: " + sinks.level);
      else if (readOnly) print("Schimbarea nivelului de log nu este permisă prin comandă pe server; modificați logging.level în config.toml");
      else if (red4extLogLevelIndex(arg) < 0) print("Nivel necunoscut: " + arg + " (trace, debug, info, warn, error, critical, off)");
      else print("Nivel setat: " + sinks.setLevel(arg));
    } else if (sub === "config") {
      if (typeof describe !== "function") print("Configurația nu este disponibilă");
      else for (const line of describe()) print(line);
    } else print(usage);
  }
  const playerId = player => { try { const id = player && typeof player === "object" ? player.id : player; return Number.isSafeInteger(id) ? String(id) : "?"; } catch (_) { return "?"; } };
  const RATE_LIMIT = 5, RATE_WINDOW_MS = 1000, MAX_TRACKED = 1024;
  const windows = new Map(); // player id -> {start, count, suppressed}
  const summarize = (who, w) => { if (w.suppressed) sinks.loader.log("warn", "Comanda 'red4ext': " + w.suppressed + " invocări ignorate de la jucătorul " + who + " (limită " + RATE_LIMIT + "/s)"); };
  function admit(who) {
    const t = now();
    let w = windows.get(who);
    if (w && t - w.start >= RATE_WINDOW_MS) { summarize(who, w); windows.delete(who); w = undefined; }
    if (!w) {
      if (windows.size >= MAX_TRACKED) {
        for (const [k, v] of windows) if (t - v.start >= RATE_WINDOW_MS) { summarize(k, v); windows.delete(k); }
        if (windows.size >= MAX_TRACKED) return false; // every tracked player is inside its window: refuse, bounded memory
      }
      windows.set(who, w = {start: t, count: 0, suppressed: 0});
    }
    if (w.count >= RATE_LIMIT) { w.suppressed++; return false; }
    w.count++;
    return true;
  }
  const handler = readOnly ? (player, args) => {
    const who = playerId(player);
    if (!admit(who)) return;
    let shown = ""; try { shown = (Array.isArray(args) ? args.map(String).join(" ") : String(args ?? "")).replace(/[\r\n]+/g, " ").slice(0, 128); } catch (_) {}
    sinks.loader.log("warn", "Comanda 'red4ext' invocată de jucătorul " + who + ": " + shown);
    try { run(args); } catch (e) { print("Eroare: " + (e && e.message || e)); }
  } : (id, args) => { try { run(args); } catch (e) { print("Eroare: " + (e && e.message || e)); } };
  let registered = false;
  if (commands && typeof commands.add === "function") {
    try { commands.add("red4ext", handler); registered = true; }
    catch (e) { sinks.loader.log("warn", "Comanda 'red4ext' nu a putut fi înregistrată: " + (e && e.message || e)); }
  } else sinks.loader.log("warn", "mp.commands nu este disponibil; comanda 'red4ext' nu este înregistrată");
  let disposed = false;
  return () => {
    if (disposed) return; disposed = true;
    if (registered && typeof commands.remove === "function") { try { commands.remove("red4ext"); } catch (_) {} }
    for (const [k, v] of windows) { try { summarize(k, v); } catch (_) {} }
    windows.clear();
  };
}
