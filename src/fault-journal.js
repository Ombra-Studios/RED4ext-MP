// Fault journal: adapted replacement for RED4ext's AssertionFailed / gsmState_SessionActive hooks.
// Engine assertions and session error codes need address hooks (unavailable on CyberMP); this records
// plugin faults (load failures, uncaught callback/hook errors) with the first JS stack frame, and named
// session transitions (core.js feeds the dispatched CyberMP stages and resourceStop).
// ELoadingScreenState values from https://docs.cyber.mp/reference/client/api/enums/eloadingscreenstate/
const RED4EXT_MP_LOADING_SCREEN_STATES = Object.freeze({1: "Started", 2: "Loading", 3: "PreEnded", 4: "Hidden"});

// maxReports: crash/ keeps the newest N reports (server-entry.js passes logging.max_files).
function createFaultJournal({side, sink, fs = null, path = null, paths = null, now = () => Date.now(), limit = 100, maxReports = 5} = {}) {
  if (side !== "server" && side !== "client") throw Error("Invalid side");
  if (!sink || typeof sink.log !== "function") throw Error("Sink required");
  if (typeof now !== "function") throw Error("Invalid clock");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw Error("Invalid fault limit");
  if (!Number.isSafeInteger(maxReports) || maxReports < 1 || maxReports > 10000) throw Error("Invalid crash report limit");
  const sessionLimit = 200, maxReportBytes = 262144, maxMessage = 1024, maxDetail = 256;
  const canWrite = side === "server" && !!fs && !!path && !!paths && typeof paths.crash === "string";
  const faults = [], events = [];
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const iso = t => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3); };
  const stamp = t => { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "-" + pad(d.getHours()) + "-" + pad(d.getMinutes()) + "-" + pad(d.getSeconds()); };
  const clip = (s, n) => { s = String(s).replace(/\r/g, ""); return s.length > n ? s.slice(0, n) : s; };
  const oneLine = s => String(s).replace(/[\r\n]+/g, " ");
  const utf8Length = s => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3; } return n; };
  const safeLog = (level, text) => { try { sink.log(level, text); } catch (_) {} };

  // V8 stack frames: "    at fn (file:line:col)" or "    at file:line:col". Only the stack string is read.
  function locate(stack) {
    if (typeof stack !== "string") return null;
    for (const raw of stack.split("\n").slice(0, 64)) {
      const m = /^\s*at\s+(?:.*\()?([^()]+?):(\d+):(\d+)\)?\s*$/.exec(raw.slice(0, 1024));
      if (m) return clip(m[1], 512) + ":" + m[2] + ":" + m[3];
    }
    return null;
  }

  function record(pluginId, phase, error) {
    const plugin = typeof pluginId === "string" && pluginId ? clip(oneLine(pluginId), 64) : "(loader)";
    const ph = typeof phase === "string" && /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(phase) ? phase : "unknown";
    let message, stack;
    try { message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error); } catch (_) { message = "<eroare neconvertibilă>"; }
    try { stack = error && typeof error === "object" ? error.stack : undefined; } catch (_) { stack = undefined; }
    const entry = Object.freeze({plugin, phase: ph, message: clip(message, maxMessage), location: locate(stack), time: now()});
    faults.push(entry);
    if (faults.length > limit) faults.splice(0, faults.length - limit);
    safeLog("error", "Defect plugin " + plugin + " (" + ph + "): " + oneLine(entry.message) + (entry.location ? " la " + entry.location : ""));
    return entry;
  }

  function sessionEvent(name, detail) {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(name)) throw Error("Invalid session event name");
    const d = detail === undefined || detail === null ? null : clip(oneLine(detail), maxDetail);
    const entry = Object.freeze({name, detail: d, time: now()});
    events.push(entry);
    if (events.length > sessionLimit) events.splice(0, events.length - sessionLimit);
    safeLog("info", "Sesiune: " + name + (d === null ? "" : " " + d));
    return entry;
  }

  // Name mapping for a LoadingScreenSystem.OnLoadingScreenStateChange feed (client). Not fed in v0.2.0: the method is
  // documented without a subscription mechanism. Documented names, numeric value otherwise.
  const loadingScreenState = value => {
    const n = Number(value);
    return Number.isInteger(n) && Object.prototype.hasOwnProperty.call(RED4EXT_MP_LOADING_SCREEN_STATES, n) ? RED4EXT_MP_LOADING_SCREEN_STATES[n] : String(value);
  };

  // Keep the newest maxReports regular files named crash-<stamp>[-N].log (ordered by stamp, then N);
  // anything else, symlinks and directories (checked with lstat) are never removed. Errors are ignored.
  function pruneReports(keep) {
    let entries;
    try { entries = fs.readdirSync(paths.crash); } catch (_) { return 0; }
    const reports = [];
    for (const name of entries) {
      const m = typeof name === "string" && /^crash-(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})(?:-(\d{1,2}))?\.log$/.exec(name);
      if (!m) continue;
      try { if (fs.lstatSync(path.join(paths.crash, name)).isFile()) reports.push({name, stamp: m[1], n: m[2] ? Number(m[2]) : 0}); } catch (_) {}
    }
    reports.sort((a, b) => a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : b.n - a.n);
    let removed = 0;
    for (let i = maxReports; i < reports.length; i++) {
      if (reports[i].name === keep) continue;
      try { fs.unlinkSync(path.join(paths.crash, reports[i].name)); removed++; } catch (_) {}
    }
    return removed;
  }

  function writeCrashReport(reason) {
    if (!canWrite) return null;
    const t = now();
    const head = ["Raport de eroare RED4ext-MP", "---------------------------", "Moment: " + iso(t), "Parte: " + side,
      "Motiv: " + oneLine(clip(reason === undefined ? "nespecificat" : reason, maxMessage)),
      "Notă: aserțiunile motorului nu sunt disponibile pe CyberMP; raportul conține doar defectele pluginurilor JS.", ""];
    const faultLines = faults.map(f => "[" + iso(f.time) + "] plugin=" + f.plugin + " faza=" + f.phase + " loc=" + (f.location || "necunoscut") + " mesaj=" + oneLine(f.message));
    const eventLines = events.slice(-50).map(e => "[" + iso(e.time) + "] " + e.name + (e.detail === null ? "" : " " + e.detail));
    const build = (fl, el) => head.concat("Defecte (" + fl.length + " din " + faults.length + "):", fl, "", "Evenimente de sesiune (" + el.length + "):", el, "").join("\n");
    let fl = faultLines, el = eventLines, contents = build(fl, el);
    // 256 KiB cap: drop oldest session events, then oldest faults.
    while (utf8Length(contents) > maxReportBytes && (el.length || fl.length)) {
      if (el.length) el = el.slice(Math.ceil(el.length / 2)); else fl = fl.slice(Math.ceil(fl.length / 2));
      contents = build(fl, el);
    }
    const taken = file => { try { fs.lstatSync(file); return true; } catch (e) { if (e && e.code === "ENOENT") return false; throw e; } };
    let temporary = null, committed = false;
    try {
      fs.mkdirSync(paths.crash, {recursive: true, mode: 0o700});
      let name = null, target = null;
      for (let i = 0; i < 100; i++) {
        const n = "crash-" + stamp(t) + (i ? "-" + i : "") + ".log", p = path.join(paths.crash, n);
        if (!taken(p)) { name = n; target = p; break; }
      }
      if (name === null) throw Error("nu există un nume liber pentru raport în această secundă");
      temporary = target + "." + Math.random().toString(36).slice(2) + ".tmp";
      const fd = fs.openSync(temporary, "wx", 0o600);
      try { fs.writeFileSync(fd, contents, "utf8"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      // Re-check right before the rename so an existing report is never replaced.
      if (taken(target)) throw Error("raportul " + name + " există deja");
      fs.renameSync(temporary, target);
      committed = true;
      safeLog("error", "Raport de eroare scris: " + name);
      pruneReports(name);
      return name;
    } catch (e) {
      safeLog("error", "Raportul de eroare nu a putut fi scris: " + (e && e.message || e));
      return null;
    } finally {
      if (!committed && temporary) { try { fs.unlinkSync(temporary); } catch (_) {} }
    }
  }

  return Object.freeze({record, list: () => faults.map(f => ({...f})), writeCrashReport, sessionEvent,
    sessionEvents: () => events.map(e => ({...e})), loadingScreenState, locate,
    clear() { faults.length = 0; events.length = 0; }});
}
