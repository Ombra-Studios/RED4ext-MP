// sdk.scripting.ScriptReport: port of RED4ext.SDK include/RED4ext/Scripting/ScriptReport.hpp and
// ScriptReport-inl.hpp (MIT). Pure JS, no host calls. The engine never fills these reports on CyberMP:
// they are fed at build time from tools/script-report.cjs output (FromAnalysis below).
// sdk.rtti.CreateScripted: blocked; the runtime entry points throw (tools/gen-scripted-types.cjs is only an
// authoring tool and is not counted as coverage).
const RED4extMPScriptModel = (() => {
  const FORMAT_BUFFER = 4096; // ScriptReport::Format: char buffer[4096]; vsnprintf keeps 4095 bytes + NUL
  const MAX_FLOAT_PRECISION = 100; // Number#toFixed/#toExponential limit; larger precisions throw
  const SEVERITIES = ["CONFLICT", "ERROR", "WARN"];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // ---- UTF-8 byte accounting (CString and vsnprintf count bytes, not UTF-16 units) ----
  const cpBytes = cp => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);
  function utf8Length(s) { let n = 0; for (const ch of s) n += cpBytes(ch.codePointAt(0)); return n; }
  // Keeps whole code points only: a JS string cannot hold the split multi-byte sequence C would keep.
  function utf8Truncate(s, max) {
    let n = 0, out = "";
    for (const ch of s) { const b = cpBytes(ch.codePointAt(0)); if (n + b > max) break; n += b; out += ch; }
    return out;
  }
  const cutNul = s => { const i = s.indexOf("\0"); return i < 0 ? s : s.slice(0, i); };

  // ---- decimal helpers for C rounding (UCRT: exact ties round half to even) ----
  function incDigits(d) { // increments a string of decimal digits, may grow by one digit
    const a = d.split("");
    for (let i = a.length - 1; i >= 0; i--) { if (a[i] !== "9") { a[i] = String(+a[i] + 1); return a.join(""); } a[i] = "0"; }
    return "1" + a.join("");
  }
  // digits: all significant digits of an exact rendering, keep: how many to keep. Returns null when the
  // dropped part is not an exact tie (the engine rounding of toFixed/toExponential is then already right).
  function tieEven(digits, keep) {
    const rest = digits.slice(keep);
    if (!/^50*$/.test(rest)) return null;
    const kept = digits.slice(0, keep);
    return kept.length && +kept[kept.length - 1] % 2 === 1 ? incDigits(kept) : kept;
  }
  // Exact decimal expansion [intDigits, fracDigits] of a finite double >= 0 (a double with F fractional bits has
  // exactly F fractional decimal digits). Built with BigInt (mantissa * 5^F); without BigInt only when F <= 100, where
  // toFixed(100) is exact. null: no exact digits, so no tie correction (a tie needs the exact digits to end there).
  function exactDecimal(abs) {
    const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, abs);
    const hi = dv.getUint32(0), lo = dv.getUint32(4), bexp = (hi >>> 20) & 0x7ff;
    const mantHi = (hi & 0xfffff) + (bexp ? 0x100000 : 0);
    if (!mantHi && !lo) return ["0", ""];
    const tz = lo ? 31 - Math.clz32(lo & -lo) : 32 + 31 - Math.clz32(mantHi & -mantHi);
    const fracBits = Math.max(0, 1075 - (bexp || 1) - tz);
    if (typeof BigInt === "function") {
      const m = (BigInt(mantHi) << 32n) | BigInt(lo), shift = (bexp || 1) - 1075;
      if (shift >= 0) return [(m << BigInt(shift)).toString(), ""];
      const k = -shift, d = (m * 5n ** BigInt(k)).toString().padStart(k + 1, "0");
      return [d.slice(0, d.length - k), d.slice(d.length - k)];
    }
    if (fracBits > MAX_FLOAT_PRECISION || abs >= 1e21) return null;
    const t = abs.toFixed(MAX_FLOAT_PRECISION), dot = t.indexOf(".");
    return [t.slice(0, dot), t.slice(dot + 1)];
  }
  function fixed(abs, p) {
    if (abs >= 1e21) { // toFixed switches to exponent form; such doubles are integers
      if (typeof BigInt !== "function") throw Error("Format: BigInt unavailable for large %f values");
      return BigInt(abs).toString() + (p ? "." + "0".repeat(p) : "");
    }
    const r = abs.toFixed(p);
    if (p >= MAX_FLOAT_PRECISION) return r;
    const exact = exactDecimal(abs);
    if (exact === null) return r;
    const [intPart, frac] = exact;
    const even = tieEven(intPart + frac, intPart.length + p);
    if (even === null) return r;
    const pad = even.padStart(intPart.length + p, "0");
    const ip = pad.slice(0, pad.length - p) || "0";
    return p ? ip + "." + pad.slice(pad.length - p) : ip;
  }
  function expo(abs, p) { // returns [mantissaDigits (1 + p), exponent]
    const parse = s => { const m = /^(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s); return [m[1] + (m[2] || ""), +m[3]]; };
    let [digits, e] = parse(abs.toExponential(p));
    const exact = abs !== 0 && p < MAX_FLOAT_PRECISION ? exactDecimal(abs) : null;
    if (exact !== null) {
      const all = (exact[0] + exact[1]).replace(/^0+/, "");
      const lead = exact[0] !== "0" ? 0 : exact[1].length - exact[1].replace(/^0+/, "").length + 1;
      const e2 = exact[0] !== "0" ? exact[0].length - 1 : -lead;
      const even = tieEven(all, p + 1);
      if (even !== null) { digits = even; e = e2; if (digits.length > p + 1) { digits = digits.slice(0, p + 1); e++; } }
    }
    return [digits, e];
  }
  const expText = (digits, e, p, alt, upper) => {
    const m = digits[0] + (p || alt ? "." : "") + digits.slice(1);
    const x = (e < 0 ? "-" : "+") + String(Math.abs(e)).padStart(2, "0");
    return m + (upper ? "E" : "e") + x;
  };
  const stripZeros = s => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

  // ---- integer argument checks: JS values carry no C type, so out-of-range values fail closed ----
  const LIMITS = {hh: 8, h: 16, "": 32, l: 32, ll: 64, j: 64, z: 64, t: 64, I64: 64, I32: 32};
  function intArg(v, len, unsigned, spec) {
    const bits = LIMITS[len];
    if (typeof v === "bigint") {
      const lo = unsigned ? 0n : -(1n << BigInt(bits - 1)), hi = unsigned ? (1n << BigInt(bits)) - 1n : (1n << BigInt(bits - 1)) - 1n;
      if (v < lo || v > hi) throw RangeError("Format argument out of range for %" + spec);
      return v < 0n ? ["-", (-v).toString()] : ["", v.toString()];
    }
    if (typeof v === "boolean") v = v ? 1 : 0;
    if (typeof v !== "number" || !Number.isSafeInteger(v)) throw TypeError("Format argument for %" + spec + " must be an integer");
    const lo = unsigned ? 0 : -(2 ** (bits - 1)), hi = unsigned ? 2 ** bits - 1 : 2 ** (bits - 1) - 1;
    if (v < lo || v > hi) throw RangeError("Format argument out of range for %" + spec);
    return v < 0 ? ["-", String(-v)] : ["", String(v)];
  }
  function toBase(dec, radix) {
    if (radix === 10) return dec;
    if (typeof BigInt === "function") return BigInt(dec).toString(radix);
    return Number(dec).toString(radix); // safe integers only reach here
  }

  // C printf subset used by ScriptReport::Format (vsnprintf). Supported: flags "-+ 0#", width and
  // precision (number or *), length hh h l ll j z t L I32 I64, conversions d i u o x X c s f F e E g G %.
  // %n, %p, %a, %A and wide conversions throw instead of guessing.
  const SPEC = /%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d*))?(hh|h|ll|l|j|z|t|L|I64|I32)?([a-zA-Z%])?/g;
  function Format(format, args = []) {
    if (typeof format !== "string") throw TypeError("Format string expected");
    if (!Array.isArray(args)) throw TypeError("Format arguments must be an array");
    format = cutNul(format);
    let ai = 0;
    const next = spec => { if (ai >= args.length) throw Error("Missing format argument for %" + spec); return args[ai++]; };
    let out = "", last = 0, m;
    SPEC.lastIndex = 0;
    while ((m = SPEC.exec(format))) {
      out += format.slice(last, m.index); last = SPEC.lastIndex;
      const [whole, flagStr, widthStr, precStr, len = "", conv] = m;
      if (!conv) throw Error("Incomplete format specifier: " + whole);
      if (conv === "%") { if (whole !== "%%") throw Error("Invalid format specifier: " + whole); out += "%"; continue; }
      const spec = whole.slice(1);
      let left = flagStr.includes("-"), zero = flagStr.includes("0");
      const plus = flagStr.includes("+"), space = flagStr.includes(" "), alt = flagStr.includes("#");
      let width = 0, prec = null;
      if (widthStr === "*") {
        const w = next(spec);
        if (!Number.isSafeInteger(w) || Math.abs(w) > 0x7fffffff) throw TypeError("Format width must be an int");
        if (w < 0) { left = true; width = -w; } else width = w;
      } else if (widthStr) width = +widthStr;
      if (precStr === "*") {
        const pv = next(spec);
        if (!Number.isSafeInteger(pv) || Math.abs(pv) > 0x7fffffff) throw TypeError("Format precision must be an int");
        prec = pv < 0 ? null : pv;
      } else if (precStr !== undefined) prec = precStr === "" ? 0 : +precStr;
      if (width > FORMAT_BUFFER * 4) width = FORMAT_BUFFER * 4; // output is truncated to 4095 bytes anyway
      const pad = (body, prefix = "", numeric = false) => {
        const n = utf8Length(prefix) + utf8Length(body);
        if (n >= width) return prefix + body;
        const fill = width - n;
        if (left) return prefix + body + " ".repeat(fill);
        if (zero && numeric) return prefix + "0".repeat(fill) + body;
        return " ".repeat(fill) + prefix + body;
      };
      const sign = neg => (neg ? "-" : plus ? "+" : space ? " " : "");
      switch (conv) {
        case "d": case "i": case "u": case "o": case "x": case "X": {
          if (len === "L") throw Error("Invalid length modifier: %" + spec);
          const unsigned = conv !== "d" && conv !== "i";
          const [neg, dec] = intArg(next(spec), len, unsigned, spec);
          let digits = toBase(dec, conv === "o" ? 8 : conv === "x" || conv === "X" ? 16 : 10);
          if (conv === "X") digits = digits.toUpperCase();
          if (prec !== null) { zero = false; digits = prec === 0 && digits === "0" ? "" : digits.padStart(prec, "0"); }
          let prefix = unsigned ? "" : sign(neg === "-");
          if (alt && conv === "o" && digits[0] !== "0") digits = "0" + digits;
          if (alt && (conv === "x" || conv === "X") && dec !== "0") prefix = conv === "x" ? "0x" : "0X";
          out += pad(digits, prefix, true);
          break;
        }
        case "c": {
          if (len) throw Error("Wide characters unsupported: %" + spec);
          let v = next(spec);
          if (typeof v === "string") { if (v.length !== 1) throw TypeError("%c expects one character"); v = v.charCodeAt(0); }
          if (!Number.isInteger(v) || v < 0 || v > 0x7f) throw RangeError("%c expects an ASCII character code");
          out += pad(String.fromCharCode(v));
          break;
        }
        case "s": {
          if (len) throw Error("Wide strings unsupported: %" + spec);
          const v = next(spec);
          if (typeof v !== "string") throw TypeError("%s expects a string");
          let s = cutNul(v);
          if (prec !== null) s = utf8Truncate(s, prec);
          out += pad(s);
          break;
        }
        case "f": case "F": case "e": case "E": case "g": case "G": {
          if (len && len !== "l" && len !== "L") throw Error("Invalid length modifier: %" + spec);
          const v = next(spec);
          if (typeof v !== "number") throw TypeError("%" + conv + " expects a number");
          const upper = conv === "F" || conv === "E" || conv === "G";
          const neg = v < 0 || Object.is(v, -0);
          if (!Number.isFinite(v)) {
            const word = Number.isNaN(v) ? "nan" : "inf";
            out += pad(upper ? word.toUpperCase() : word, sign(neg && !Number.isNaN(v)));
            break;
          }
          const p = prec === null ? 6 : prec;
          if (p > MAX_FLOAT_PRECISION) throw RangeError("Format precision above " + MAX_FLOAT_PRECISION + " unsupported");
          const abs = Math.abs(v);
          let body;
          if (conv === "f" || conv === "F") {
            body = fixed(abs, p);
            if (alt && p === 0) body += ".";
          } else if (conv === "e" || conv === "E") {
            const [digits, e] = expo(abs, p);
            body = expText(digits, e, p, alt, upper);
          } else {
            const P = p === 0 ? 1 : p;
            const [digits, e] = expo(abs, P - 1);
            const X = abs === 0 ? 0 : e;
            if (P > X && X >= -4) { body = fixed(abs, P - 1 - X); if (alt && !body.includes(".")) body += "."; }
            else body = expText(digits, X, P - 1, alt, upper);
            if (!alt) {
              const at = body.search(/[eE]/);
              body = at < 0 ? stripZeros(body) : stripZeros(body.slice(0, at)) + body.slice(at);
            }
          }
          out += pad(body, sign(neg), true);
          break;
        }
        default:
          throw Error("Unsupported format conversion: %" + spec);
      }
    }
    out += format.slice(last);
    return utf8Truncate(cutNul(out), FORMAT_BUFFER - 1);
  }

  // ---- ScriptReport ----
  const UINT32_MAX = 0xffffffff;
  function checkErrors(errors) {
    if (errors === null) return null;
    if (!Array.isArray(errors)) throw TypeError("ScriptReport.errors must be an array or null");
    return errors;
  }
  function Create(errors, maxErrors = 0) {
    if (!Number.isInteger(maxErrors) || maxErrors < 0 || maxErrors > UINT32_MAX) throw RangeError("maxErrors must be a uint32");
    const report = {
      fillErrors: true,        // usually CBaseEngine::scriptsSilentValidation
      unk10: [],               // own storage, used by the default constructor
      errors: null,            // usually CBaseEngine::scriptsValidationErrors
      maxErrors,               // stored, never enforced (as upstream)
      AddValidationError(format, ...args) { add(report, format, args); },
      AddBindingError(format, ...args) { add(report, format, args); },
      HasErrors() { const e = checkErrors(report.errors); return !!e && e.length > 0; },
      ToString() {
        const e = checkErrors(report.errors);
        if (!e || !e.length) return "";
        if (e.some(x => typeof x !== "string")) throw TypeError("ScriptReport.errors must contain strings");
        return e.join("\n");
      }
    };
    if (errors === undefined) report.errors = report.unk10; // ScriptReport()
    else report.errors = checkErrors(errors) ?? (() => { throw TypeError("ScriptReport errors array expected"); })();
    return Object.seal(report);
  }
  function add(report, format, args) {
    const e = checkErrors(report.errors);
    if (typeof report.fillErrors !== "boolean") throw TypeError("ScriptReport.fillErrors must be a boolean");
    if (e && report.fillErrors) e.push(Format(format, args));
  }

  // ---- adapter: tools/script-report.cjs analyzeScripts() result -> ScriptReport ----
  // Blocking findings (CONFLICT, ERROR) become validation errors. Warnings are skipped unless
  // options.warnings is true; NATIVE_FUNC (upstream: "Missing native global function") is then a binding error.
  function checkAnalysis(result) {
    if (!result || typeof result !== "object" || result.format !== 1 || !Array.isArray(result.findings)) throw TypeError("Expected a script-report result (format 1)");
    for (const f of result.findings) {
      if (!f || typeof f !== "object" || !SEVERITIES.includes(f.severity) || typeof f.code !== "string" || typeof f.message !== "string" || !Array.isArray(f.refs)) {
        throw TypeError("Invalid script-report finding");
      }
      for (const r of f.refs) {
        if (!r || typeof r !== "object" || typeof r.file !== "string" || !Number.isInteger(r.line) || (r.plugin !== null && r.plugin !== undefined && typeof r.plugin !== "string")) {
          throw TypeError("Invalid script-report reference");
        }
      }
    }
  }
  const refText = refs => refs.map(r => " at " + r.file + ":" + r.line + (r.plugin ? " (" + r.plugin + ")" : "")).join(",");
  function FromAnalysis(result, options = {}) {
    if (!options || typeof options !== "object") throw TypeError("Invalid FromAnalysis options");
    for (const k of Object.keys(options)) if (!["errors", "maxErrors", "warnings"].includes(k)) throw TypeError("Unknown FromAnalysis option: " + k);
    checkAnalysis(result);
    const report = Create(options.errors, options.maxErrors ?? 0);
    for (const f of result.findings) {
      const args = [f.severity, f.code, f.message, refText(f.refs)];
      if (f.severity !== "WARN") report.AddValidationError("[%s] %s: %s%s", ...args);
      else if (options.warnings === true) {
        if (f.code === "NATIVE_FUNC") report.AddBindingError("[%s] %s: %s%s", ...args);
        else report.AddValidationError("[%s] %s: %s%s", ...args);
      }
    }
    return report;
  }

  // ---- sdk.rtti.CreateScripted: blocked ----
  // Upstream: IRTTISystem::CreateScriptedClass/Enum/Bitfield (RTTISystem.hpp). CyberMP exposes no runtime
  // script type registration (https://docs.cyber.mp/reference/client/working-with-game-natives/ covers calls
  // into existing types only) and documents no way to ship new script types to clients.
  const UNAVAILABLE = "CreateScripted unavailable: CyberMP has no runtime script type registration and documents no way " +
    "to load new script types on clients (tools/gen-scripted-types.cjs only writes local authoring stubs)";
  const unavailable = () => { throw Error(UNAVAILABLE); };
  const Scripted = Object.freeze({CreateScripted: unavailable, CreateScriptedClass: unavailable, CreateScriptedEnum: unavailable,
    CreateScriptedBitfield: unavailable, available: false, message: UNAVAILABLE});

  // Plugin view: same functions, gated by the plugin liveness check (reports already created stay usable,
  // they are plain values).
  function forPlugin(requireActive) {
    if (typeof requireActive !== "function") throw TypeError("Invalid requireActive");
    const gated = fn => (...a) => { requireActive(); return fn(...a); };
    return Object.freeze({
      ScriptReport: Object.freeze({Create: gated(Create), Format: gated(Format), FromAnalysis: gated(FromAnalysis), FORMAT_BUFFER}),
      Scripted
    });
  }

  return Object.freeze({
    ScriptReport: Object.freeze({Create, Format, FromAnalysis, FORMAT_BUFFER}),
    Scripted, forPlugin,
    capabilities: Object.freeze({scriptReport: true, engineReports: false, createScripted: false})
  });
})();
