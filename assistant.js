/* ============================================================
   assistant.js: the browser side of the AI assistant (PRODUCT-PLAN.md Phase 3).

   The ONLY file that calls the ai-assist Edge Function. It does nothing
   until someone asks a question, and only when AI_ENABLED is on in config.js.
   With it off, the backend down, or the page opened over file://, the lab
   works exactly as without it.

   Browser global: EulerAssistant.
     isEnabled()                                switched on and usable here
     ask({ mode, question, messages, context }) -> Promise<{ text, truncated, used, limit }>

   Pure helpers (also exported for Node; test.js checks them):
     summarizeResults(d)   a short, scalar-only summary of a run: the only results ever sent
     idealStar(...)        p*, u* of the ideal-gas exact Riemann solution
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
                       shockAtEndWall: a.times.shockAtWall, testTime: a.times.testTime, testTimeEndedBy: a.times.limitedBy };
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

  const api = { summarizeResults, idealStar, compactCase, historyFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---------- browser side ----------
  const cfg = root.EULERLAB_CONFIG || {};

  function isEnabled() {
    return !!(cfg.AI_ENABLED && core && root.EulerAccount && root.EulerAccount.isEnabled());
  }

  async function ask({ mode, question, messages, context }) {
    if (!isEnabled()) throw new Error("The assistant isn’t available on this site yet.");
    const req = core.checkRequest({
      mode, question: question || "", history: historyFor(messages),
      case_json: context ? compactCase(context.case) : null,
      results_summary: context && context.sol ? summarizeResults(context) : null,
    });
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

  root.EulerAssistant = Object.assign({ isEnabled, ask }, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
