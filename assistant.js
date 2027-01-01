/* ============================================================
   assistant.js: the browser side of the AI assistant (PRODUCT-PLAN.md Phase 3).

   The ONLY browser file that calls the AI. It does nothing until someone asks
   a question, and only when AI_ENABLED is on in config.js. With it off, the
   backend down, or the page opened over file://, the lab works exactly as
   without it. Two routes:
     - signed in: the ai-assist Edge Function, with our key and a daily limit;
     - own key:   the user's Gemini key, kept in this browser's local storage and
                  sent only to Google. It never reaches our server.

   Browser global: EulerAssistant.
     isEnabled()                                switched on and usable here
     hasOwnKey(), setOwnKey(key, { ageConfirmed }), clearOwnKey()
     ask({ mode, question, messages, context }) -> Promise<{ text, truncated, used, limit }>

   Pure helpers (also exported for Node; test.js checks them):
     summarizeResults(d)   a short, scalar-only summary of a run: the only results ever sent
     idealStar(...)        p*, u* of the ideal-gas exact Riemann solution
     caseFromReply(text)   "set up" reply -> validated case; describeCase(c) previews it
     compactCase(c)        the case without output settings; long area tables thinned
     historyFor(messages)  the last few turns, in the shape core.js accepts

   Load order: after supabase/functions/ai-assist/core.js, config.js and account.js.
   ============================================================ */
(function (root) {
  "use strict";

  const core = root.EulerAICore || (typeof require === "function" ? require("./supabase/functions/ai-assist/core") : null);
  const SIG = 5;                    // significant figures sent
  const TABLE_POINTS = 60;          // area-table points sent
  const T_FROZEN = 2500;            // K: frozen composition is a poor model above this (CLAUDE.md §8.15)
  const TIMEOUT_MS = 75000;         // a little longer than the function's own limit

  // ---------- pure helpers ----------
  const num = v => (typeof v === "number" && Number.isFinite(v) ? Number(v.toPrecision(SIG)) : null);
  // Drop missing values, round the rest.
  function _clean(o) {
    const out = {};
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "number") { if (num(v) != null) out[k] = num(v); }
      else if (v && typeof v === "object" && !Array.isArray(v)) { const c = _clean(v); if (Object.keys(c).length) out[k] = c; }
      else if (v != null && v !== "") out[k] = v;
    }
    return out;
  }
  function _range(a) {
    if (!a || !a.length) return undefined;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < a.length; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; }
    return { min: lo, max: hi };
  }
  function _L1(a, b) {
    if (!a || !b || a.length !== b.length || !a.length) return undefined;
    let d = 0, m = 0;
    for (let i = 0; i < a.length; i++) { d += Math.abs(a[i] - b[i]); m = Math.max(m, Math.abs(b[i])); }
    return m > 0 ? d / a.length / m : undefined;
  }

  // Star state of the ideal-gas exact solution. solver.js returns fields only, so sample it at the
  // contact, x/t = u*: iterate x/t -> u(x/t), which is u* on both sides of the contact.
  function idealStar(left, right, gamma, exactRiemann) {
    const at = xi => { const e = exactRiemann(left, right, gamma, 0, 1, [xi]); return e && { pStar: e.p[0], uStar: e.u[0] }; };
    let xi = 0;
    for (let k = 0; k < 100; k++) {
      const q = at(xi);
      if (!q) return null;                                    // vacuum: no star state
      if (Math.abs(q.uStar - xi) <= 1e-9 * Math.max(1, Math.abs(xi))) return q;
      xi = q.uStar;
    }
    return null;
  }

  // Shock Mach number from the pressure ratio across it, constant γ (Anderson, Modern Compressible Flow, Eq. 3.57 inverted)
  const _machOfShock = (ratio, g) => Math.sqrt(1 + (g + 1) / (2 * g) * (ratio - 1));
  function _wave(p, pStar, w, gamma) {
    if (w) return { kind: w.kind, shockMach: w.kind === "shock" ? w.mach : undefined, T: w.T, rho: w.rho };
    if (!(pStar > 0)) return undefined;
    return pStar > p ? { kind: "shock", shockMach: _machOfShock(pStar / p, gamma) } : { kind: "rarefaction" };
  }

  /* d: { case, sol, t, tEnd, exact, riemann, analysis, viscous }
       case      the case that was solved (the case.js format)
       sol       extract() / extractNozzle() fields at time t; only ranges and end values are used
       exact     the exact solution's fields on the same grid (shock tube), or quasi1DSolution()
       riemann   riemannGasSolve() result (real gas), or { pStar, uStar } (ideal gas)
       analysis  facilityAnalysis() result
       viscous   { regime, xShock, reliable } from the boundary-layer coupling */
  function summarizeResults(d) {
    const c = d.case, sol = d.sol, si = !(c.gas && typeof c.gas.gamma === "number"), warnings = [];
    const out = {
      workspace: c.kind, units: si ? "SI (m, s, kg, Pa, K)" : "non-dimensional, R = 1",
      time: { t: d.t, tEnd: d.tEnd, finished: d.t >= d.tEnd * (1 - 1e-9) ? "yes" : "no" },
    };
    if (out.time.finished === "no") warnings.push("The run has not reached its end time, or an earlier frame is shown.");
    if (sol) out.simulated = { rho: _range(sol.rho), u: _range(sol.u), p: _range(sol.p), T: _range(sol.T), M: _range(sol.M) };

    if (c.kind === "shocktube") {
      const r = d.riemann;
      if (r) {
        const g = c.gas && c.gas.gamma;
        out.exactRiemann = { pStar: r.pStar, uStar: r.uStar, leftWave: _wave(c.left.p, r.pStar, r.left, g), rightWave: _wave(c.right.p, r.pStar, r.right, g) };
      }
      if (d.exact && sol) out.densityL1DifferenceFromExact = _L1(sol.rho, d.exact.rho);
    } else if (c.kind === "nozzle") {
      const n = sol ? sol.x.length - 1 : 0, e = d.exact;
      out.backPressureRatio = c.pb / c.p0;
      if (sol) out.simulatedExit = { M: sol.M[n], p: sol.p[n], T: sol.T[n], mdot: sol.mdot[n], totalPressureRatio: sol.pt[n] / c.p0 };
      if (e) {
        out.exactQuasi1D = { regime: e.regime, xShock: e.xShock, xThroat: e.xThroat, mdot: e.mdot[0], exitMach: e.M[e.M.length - 1],
                             totalPressureRatioAtExit: e.pt[e.pt.length - 1] / c.p0,
                             chokedBelowPbOverP0: e.pSubExit / c.p0, shockAtExitPbOverP0: e.pShockAtExit / c.p0, designPbOverP0: e.pSupExit / c.p0 };
        if (e.regime === "shock") warnings.push("Inviscid shock position: a measured shock sits further upstream because of the boundary layer.");
      }
      if (d.viscous) {
        out.withBoundaryLayer = { regime: d.viscous.regime, xShock: d.viscous.xShock, reliable: d.viscous.reliable ? "yes" : "no" };
        if (!d.viscous.reliable) warnings.push("The boundary-layer result is not reliable: the layer separates or the coupling did not converge.");
      }
    } else if (c.kind === "facility" && d.analysis) {
      const a = d.analysis, st = k => ({ p: a.states[k].p, T: a.states[k].T, rho: a.states[k].rho, u: a.states[k].u });
      out.analysis = { incidentShockMach: a.Ms, incidentShockSpeed: a.W, reflectedShockMach: a.reflected.Mr, state2: st(2), state3: st(3), state5: st(5),
                       tailoring: a.interaction.tailoring, pressureRatioAfterInteraction: a.interaction.pStarOverP5,
                       shockAtEndWall: a.times.shockAtWall, testTime: Math.max(0, a.times.testTime), testTimeEndedBy: a.times.limitedBy };
      if (!(a.times.testTime > 0)) warnings.push("No test time: the expansion reflected from the driver's end wall overtakes the shock before it reaches the test section, so state 5 is not held.");
    }

    const T = Math.max(sol ? _range(sol.T).max : 0, d.analysis ? d.analysis.states[5].T : 0);
    if (si && T > T_FROZEN) warnings.push("Temperatures exceed " + T_FROZEN + " K: real gases dissociate there, and this frozen-composition model over-predicts T.");
    const res = _clean(out);
    if (warnings.length) res.warnings = warnings;
    return res;
  }

  function compactCase(c) {
    const o = JSON.parse(JSON.stringify(c));
    delete o.output;
    const g = o.geometry;
    if (g && g.type === "table" && Array.isArray(g.x) && g.x.length > TABLE_POINTS) {
      const pick = a => Array.from({ length: TABLE_POINTS }, (_, i) => num(a[Math.round(i * (a.length - 1) / (TABLE_POINTS - 1))]));
      g.note = "area table thinned from " + g.x.length + " points";
      g.x = pick(g.x); g.A = pick(g.A);
    }
    return o;
  }

  // messages: [{ role: "user" | "model", text }]. Starts on a user turn, as Gemini requires.
  function historyFor(messages) {
    const h = (messages || []).slice(-core.HISTORY_MAX).map(m => ({ role: m.role, text: m.text.slice(0, core.HISTORY_TEXT_MAX) }));
    while (h.length && h[0].role !== "user") h.shift();
    return h;
  }

  // ---------- set up: AI reply -> validated case ----------
  // An AI-written case is untrusted input. normalizeCase checks its structure; this adds physical
  // ranges and run-time limits, and copies known fields only.
  const GAS_MODELS = ["thermally-perfect", "calorically-perfect"], FLUX_NAMES = ["HLLC", "HLL", "Roe", "Rusanov"];
  const LIMITS = { N: [50, 1000], cfl: [0.05, 0.5], L: [1e-3, 100], T: [100, 5000], p: [1, 1e9], u: [-5000, 5000],
                   ndPositive: [1e-6, 1e6], ndU: [-100, 100], gamma: [1.05, 1.67], AR: [1, 100], Athroat: [1e-8, 10] };
  const MAX_CROSSINGS = 300;        // longest run: tEnd in domain lengths over a sound speed
  const NAME_MAX = 80, NOTE_MAX = 1500, SOLVE_ITERS = 40;

  function _dep(name, file) {       // a math-layer function: a global in the browser, a module in Node
    if (typeof root[name] !== "undefined") return root[name];
    return typeof require === "function" ? require(file)[name] : undefined;
  }
  function _in(v, lim, what) {
    if (typeof v !== "number" || !(v >= lim[0] && v <= lim[1])) throw new Error(what + " is outside the range the lab accepts (" + lim[0] + " to " + lim[1] + ").");
    return v;
  }
  function _of(v, list, dflt, what) {
    if (v == null) return dflt;
    if (!list.includes(v)) throw new Error("Unknown " + what + ".");
    return v;
  }
  // GASES is a top-level const in gas.js: visible by name to other scripts, but not a property of window.
  const _gasNames = () => Object.keys(typeof GASES !== "undefined" ? GASES : require("./gas").GASES);

  function checkedCase(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("The case is not an object.");
    const c = _dep("normalizeCase", "./case")(input), o = { kind: c.kind, name: String(c.name).slice(0, NAME_MAX) };
    const numerics = { N: Math.round(_in(c.numerics.N, LIMITS.N, "The number of cells")), cfl: _in(c.numerics.cfl, LIMITS.cfl, "CFL"),
                       flux: _of(c.numerics.flux, FLUX_NAMES, "HLLC", "flux") };
    const gasOf = g => {
      const spec = typeof g === "string" ? { name: g } : g || {};
      if (typeof spec.gamma === "number") return { gamma: _in(spec.gamma, LIMITS.gamma, "γ") };
      return { name: _of(spec.name, _gasNames(), undefined, "gas"), model: _of(spec.model || c.thermo, GAS_MODELS, GAS_MODELS[0], "gas model") };
    };
    const duration = (t, L, a) => { if (!(t > 0) || t * a / L > MAX_CROSSINGS) throw new Error("The end time doesn’t suit this setup."); return t; };
    const soundSI = T => 20 * Math.sqrt(T);                  // m/s, air; only sizes the run-time limit

    if (c.kind === "shocktube") {
      const two = !!c.gasLeft;
      if (two) { o.gasLeft = gasOf(c.gasLeft); o.gasRight = gasOf(c.gasRight); } else o.gas = gasOf(c.gas);
      const nd = !two && "gamma" in o.gas;
      const state = (s, side) => nd
        ? { rho: _in(s.rho, LIMITS.ndPositive, "Density " + side), u: _in(s.u, LIMITS.ndU, "Velocity " + side), p: _in(s.p, LIMITS.ndPositive, "Pressure " + side) }
        : { p: _in(s.p, LIMITS.p, "Pressure " + side), T: _in(s.T, LIMITS.T, "Temperature " + side), u: _in(s.u, LIMITS.u, "Velocity " + side) };
      o.left = state(c.left, "(left)"); o.right = state(c.right, "(right)");
      o.L = _in(c.L, LIMITS.L, "The tube length");
      if (!(c.diaphragm > 0 && c.diaphragm < o.L)) throw new Error("The diaphragm is not inside the tube.");
      o.diaphragm = c.diaphragm; o.bc = _of(c.bc, ["transmissive", "reflective", "periodic"], "transmissive", "boundary condition");
      const a = nd ? Math.max(...[o.left, o.right].map(s => Math.sqrt(o.gas.gamma * s.p / s.rho))) : soundSI(Math.max(o.left.T, o.right.T));
      o.numerics = numerics; o.tEnd = duration(c.tEnd, o.L, a);
    } else if (c.kind === "nozzle") {
      o.gas = gasOf(c.gas);
      const nd = "gamma" in o.gas, g = c.geometry;
      o.geometry = { type: _of(g.type, ["CD", "convergent", "divergent"], "CD", "nozzle type"), AR: _in(g.AR, LIMITS.AR, "The area ratio"), L: _in(g.L, LIMITS.L, "The nozzle length"),
                     Athroat: nd ? 1 : _in(g.Athroat == null ? 1e-3 : g.Athroat, LIMITS.Athroat, "The throat area") };
      o.p0 = _in(c.p0, nd ? LIMITS.ndPositive : LIMITS.p, "Reservoir pressure"); o.T0 = _in(c.T0, nd ? LIMITS.ndPositive : LIMITS.T, "Reservoir temperature");
      if (!(c.pb > 0 && c.pb <= o.p0)) throw new Error("The back pressure must be above zero and at most the reservoir pressure.");
      o.pb = c.pb; o.numerics = numerics; o.tEnd = duration(c.tEnd, o.geometry.L, nd ? Math.sqrt(o.gas.gamma * o.T0) : soundSI(o.T0));
    } else {
      o.driver = _of(c.driver, _gasNames(), undefined, "driver gas"); o.driven = _of(c.driven, _gasNames(), undefined, "driven gas");
      if (!o.driver || !o.driven) throw new Error("The driver or driven gas is missing.");
      o.thermo = _of(c.thermo, GAS_MODELS, GAS_MODELS[0], "gas model");
      for (const k of ["p4", "p1"]) o[k] = _in(c[k], LIMITS.p, k);
      for (const k of ["T4", "T1"]) o[k] = _in(c[k], LIMITS.T, k);
      for (const k of ["L4", "L1"]) o[k] = _in(c[k], LIMITS.L, k);
      if (!(o.p4 > o.p1)) throw new Error("The driver pressure p4 must be above the driven pressure p1.");
      o.simulate = true; o.numerics = Object.assign(numerics, { N: c.numerics.N === 400 ? 600 : numerics.N });
    }
    return _dep("normalizeCase", "./case")(o);
  }

  // Solve p4 for a wanted T5 or incident Ms with the lab's own analysis; the model's p4 is only a guess.
  function _solveTarget(c, targets) {
    const t = targets && typeof targets === "object" ? targets : {};
    const key = typeof t.T5 === "number" ? "T5" : typeof t.Ms === "number" ? "Ms" : null;
    if (c.kind !== "facility" || !key) return null;
    const analysis = _dep("facilityAnalysis", "./facility"), want = t[key];
    const value = p4 => { const a = analysis(Object.assign({}, c, { p4 })); return key === "T5" ? a.states[5].T : a.Ms; };
    let lo = c.p1 * 1.05, hi = LIMITS.p[1];
    if (!(value(lo) < want && value(hi) > want)) throw new Error("This driver gas can’t reach " + key + " = " + num(want) + " from p1 = " + num(c.p1) + " Pa. Try helium or hydrogen, or a hotter driver.");
    for (let k = 0; k < SOLVE_ITERS; k++) { const mid = Math.sqrt(lo * hi); if (value(mid) < want) lo = mid; else hi = mid; }
    c.p4 = Number(Math.sqrt(lo * hi).toPrecision(4));
    return key + " = " + num(value(c.p4)) + (key === "T5" ? " K" : "") + " needs p4 = " + num(c.p4 / 1000) + " kPa (solved by the lab).";
  }

  // Reply text of mode "setup" -> { case | null, note, solved | null }. Throws a readable message.
  function caseFromReply(text) {
    let r;
    try { r = JSON.parse(String(text).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")); } catch (e) { r = null; }
    if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("The assistant’s setup couldn’t be read. Please try again.");
    const note = typeof r.note === "string" ? r.note.slice(0, NOTE_MAX) : "";
    if (r.case == null) return { case: null, solved: null, note: note || "This can’t be set up in the lab. Try describing it another way." };
    try {
      const c = checkedCase(r.case);
      return { case: c, solved: _solveTarget(c, r.targets), note };
    } catch (e) {
      throw new Error("The assistant’s setup wasn’t valid, so it wasn’t loaded. " + e.message);
    }
  }

  // One line per important value, for the preview shown before a case is loaded.
  function describeCase(c) {
    const kPa = p => num(p / 1000) + " kPa", gas = g => (typeof g.gamma === "number" ? "γ = " + g.gamma : g.name);
    if (c.kind === "facility") return ["Driver " + c.driver + ": " + kPa(c.p4) + ", " + num(c.T4) + " K, " + num(c.L4) + " m",
                                       "Driven " + c.driven + ": " + kPa(c.p1) + ", " + num(c.T1) + " K, " + num(c.L1) + " m"];
    if (c.kind === "nozzle") {
      const nd = "gamma" in c.gas;
      return [gas(c.gas) + ", " + c.geometry.type + ", area ratio " + num(c.geometry.AR) + ", L = " + num(c.geometry.L) + (nd ? "" : " m"),
              nd ? "p₀ = " + num(c.p0) + ", T₀ = " + num(c.T0) + ", p_b = " + num(c.pb) : "p₀ = " + kPa(c.p0) + ", T₀ = " + num(c.T0) + " K, p_b = " + kPa(c.pb)];
    }
    const side = (s, g) => (s.rho != null ? "ρ = " + num(s.rho) + ", u = " + num(s.u) + ", p = " + num(s.p) : gas(g) + ", " + kPa(s.p) + ", " + num(s.T) + " K" + (s.u ? ", " + num(s.u) + " m/s" : ""));
    return ["Left: " + side(c.left, c.gasLeft || c.gas), "Right: " + side(c.right, c.gasRight || c.gas),
            "L = " + num(c.L) + (c.left.rho != null ? "" : " m") + ", end time " + num(c.tEnd) + (c.left.rho != null ? "" : " s")];
  }

  const api = { caseFromReply, checkedCase, describeCase, summarizeResults, idealStar, compactCase, historyFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---------- browser side ----------
  const cfg = root.EULERLAB_CONFIG || {};
  const KEY_STORE = "eulerlab-gemini-key", KEY_SHAPE = /^[A-Za-z0-9._-]{20,300}$/;
  const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/";   // also in _headers (connect-src)

  function isEnabled() {
    return !!(cfg.AI_ENABLED && core) && location.protocol !== "file:";
  }

  // ---------- own key ----------
  function _key() { try { return localStorage.getItem(KEY_STORE); } catch (e) { return null; } }
  function hasOwnKey() { return !!_key(); }
  function setOwnKey(key, opts) {
    const k = String(key || "").trim();
    if (!KEY_SHAPE.test(k)) throw new Error("That doesn’t look like a Gemini API key.");
    if (!(opts && opts.ageConfirmed)) throw new Error("Please confirm that you are 18 or older.");   // Google's terms for the API
    try { localStorage.setItem(KEY_STORE, k); } catch (e) { throw new Error("This browser doesn’t allow the site to store the key."); }
  }
  function clearOwnKey() { try { localStorage.removeItem(KEY_STORE); } catch (e) { /* nothing stored */ } }

  async function _askGoogle(req) {
    let res, data = null;
    try {
      res = await fetch(GEMINI_URL + core.DEFAULT_MODEL + ":generateContent", {
        method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS), referrerPolicy: "no-referrer", body: JSON.stringify(core.geminiBody(req)),
        headers: { "x-goog-api-key": _key(), "Content-Type": "application/json" },
      });
      data = await res.json().catch(() => null);
    } catch (e) {
      throw new Error("Couldn’t reach Google’s Gemini service. Please try again in a minute.");
    }
    if (res.status === 429) throw new Error("Google says your key has reached its limit. Check your plan, or try again later.");
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("Google refused the request (status " + res.status + "). Check that your key is valid and allowed to use the Gemini API.");
    if (!res.ok) throw new Error("Google’s Gemini service didn’t answer (status " + res.status + "). Please try again in a minute.");
    const out = core.readReply(data);
    if (out.blocked) throw new Error("The AI service gave no answer to this question. Try wording it differently.");
    return out;
  }

  async function ask({ mode, question, messages, context }) {
    if (!isEnabled()) throw new Error("The assistant isn’t available on this site yet.");
    const req = core.checkRequest({
      mode, question: question || "", history: historyFor(messages),
      case_json: context ? compactCase(context.case) : null,
      results_summary: context && context.sol ? summarizeResults(context) : null,
    });
    if (hasOwnKey()) return _askGoogle(req);
    if (!(root.EulerAccount && root.EulerAccount.isEnabled())) throw new Error("Add your own Gemini key to use the assistant here.");
    const token = await root.EulerAccount.accessToken();
    let res, data;
    try {
      res = await fetch(cfg.SUPABASE_URL + "/functions/v1/ai-assist", {
        method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS), body: JSON.stringify(req),
        headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      });
      data = await res.json();
    } catch (e) {
      throw new Error("Couldn’t reach the assistant. Please try again in a minute; the lab itself still works.");
    }
    if (!res.ok || typeof data.text !== "string") throw new Error(data.message || "The assistant couldn’t answer. Please try again.");
    return data;
  }

  root.EulerAssistant = Object.assign({ isEnabled, ask, hasOwnKey, setOwnKey, clearOwnKey }, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
