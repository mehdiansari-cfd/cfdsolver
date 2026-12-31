/* ============================================================
   teaching.js: teaching modules and their questions (PRODUCT-PLAN.md Phase 4).

   A module is a lab case plus questions. The expected answer to every numeric
   question is COMPUTED from the solver's exact solutions when it is needed
   (riemannGasSolve, quasi1DSolution, facilityAnalysis), never typed in.

   Pure helpers (exported for Node; test.js checks them). Global: EulerTeach.
     MODULES, moduleById(id)       ready-made modules
     METRICS[kind]                 quantities a question can ask for
     expectedAnswer(case, q)       the answer, in the unit the student sees
     parseSet, formatSet           "pb = 0.75" <-> { pb: 0.75 }
     checkAnswer(key, given)       same rule as the database's submit_answer
     splitAssignment(case, qs)     { questions } safe to show + { answers } to keep
   Browser helper (no math):
     quiz(opts)                    the question list as a DOM element

   A question: { id, type: "number" | "choice", prompt, hint?, ... }
     number:  metric, tol (relative), set? { "dotted.path": value } applied to the case first
     choice:  options [{ value, label }], and either metric (+ set) or answer
   Load order: after case.js.
   ============================================================ */
(function (root) {
  "use strict";

  const node = typeof module !== "undefined" && module.exports && typeof require === "function";
  const lib = node
    ? Object.assign({}, require("./solver"), require("./nozzle"), require("./facility"), require("./case"))
    : { normalizeCase, caseToParams, setPath, riemannGasSolve, initNozzleState, quasi1DSolution, facilityAnalysis, facilityDesignP4 };

  const KPA = 1e3, MS = 1e3, PERCENT = 100;
  const DEFAULT_TOL = 0.02;              // 2 %: wide enough for a value read off the simulated plots
  const TOL_MAX = 0.2, ZERO = 1e-9;
  const LIMITS = { questions: 20, prompt: 1000, options: 6, title: 200, instructions: 4000 };
  const DESIGN_MACH = 3;                 // target Ms of the "design" metric

  // ---------- the solver's own answers ----------
  // A γ-law gas with R = 1 in gas.js form, so riemannGasSolve also covers the non-dimensional cases.
  function _gammaGas(gamma) {
    const cp = gamma / (gamma - 1);
    return { name: "ideal", R: 1, cp: () => cp, h: T => cp * T, phi: T => cp * Math.log(T) };
  }

  function _facts(input) {
    const c = lib.normalizeCase(input), P = lib.caseToParams(c);
    if (c.kind === "shocktube") {
      const legacy = P.gamma != null, g = legacy ? _gammaGas(P.gamma) : null;
      const st = s => (legacy ? { p: s.p, T: s.p / s.rho, u: s.u } : s);
      const r = lib.riemannGasSolve(g || P.gasLeft || P.gas, st(c.left), g || P.gasRight || P.gas, st(c.right));
      if (!r) throw new Error("this case forms a vacuum.");
      const shock = r.right.kind === "shock" ? r.right : r.left.kind === "shock" ? r.left : null;
      return { c, legacy, r, shock };
    }
    if (c.kind === "nozzle") return { c, legacy: P.gamma != null, q: lib.quasi1DSolution(lib.initNozzleState(P), "auto") };
    return { c, legacy: false, a: lib.facilityAnalysis(P.facility), facility: P.facility };
  }
  const _last = a => a[a.length - 1];

  // si: the unit shown for SI cases and the factor from SI to it. Non-dimensional cases show neither.
  const METRICS = {
    shocktube: {
      pStar:         { label: "Pressure between the waves, p*",      si: ["kPa", 1 / KPA], of: f => f.r.pStar },
      uStar:         { label: "Contact-surface velocity, u*",        si: ["m/s", 1], of: f => f.r.uStar },
      shockMach:     { label: "Shock Mach number",                   of: f => f.shock && f.shock.mach },
      rhoBehind:     { label: "Density just behind the shock",       si: ["kg/m³", 1], of: f => f.shock && f.shock.rho },
      TBehind:       { label: "Temperature just behind the shock",   si: ["K", 1], of: f => f.shock && f.shock.T },
      shockPosition: { label: "Shock position at the end time",      si: ["m", 1], of: f => f.shock && f.c.diaphragm + f.shock.speed * f.c.tEnd },
      contactPosition: { label: "Contact position at the end time",  si: ["m", 1], of: f => f.c.diaphragm + f.r.uStar * f.c.tEnd },
    },
    nozzle: {
      regime:        { label: "Flow regime", text: true,             of: f => f.q.regime },
      exitMach:      { label: "Exit Mach number",                    of: f => _last(f.q.M) },
      exitPressure:  { label: "Exit pressure",                       si: ["kPa", 1 / KPA], of: f => _last(f.q.p) },
      xShock:        { label: "Shock position x",                    si: ["m", 1], of: f => f.q.xShock },
      mdot:          { label: "Mass flow rate",                      si: ["kg/s", 1], of: f => f.q.mdot[0] },
      exitTotalPressureRatio: { label: "Exit total pressure / p₀",   of: f => _last(f.q.pt) / f.c.p0 },
      chokingRatio:  { label: "Highest choked back pressure, p_b/p₀", of: f => f.q.pSubExit / f.c.p0 },
      shockAtExitRatio: { label: "p_b/p₀ that puts a shock at the exit", of: f => f.q.pShockAtExit / f.c.p0 },
      designRatio:   { label: "Design back pressure, p_b/p₀",        of: f => f.q.pSupExit / f.c.p0 },
    },
    facility: {
      Ms:            { label: "Incident shock Mach number Mₛ",       of: f => f.a.Ms },
      u2:            { label: "Gas velocity behind the incident shock, u₂", si: ["m/s", 1], of: f => f.a.u2 },
      p2:            { label: "Pressure behind the incident shock, p₂", si: ["kPa", 1 / KPA], of: f => f.a.states[2].p },
      T2:            { label: "Temperature behind the incident shock, T₂", si: ["K", 1], of: f => f.a.states[2].T },
      p5:            { label: "Reflected-shock pressure p₅",         si: ["kPa", 1 / KPA], of: f => f.a.states[5].p },
      T5:            { label: "Reflected-shock temperature T₅",      si: ["K", 1], of: f => f.a.states[5].T },
      Mr:            { label: "Reflected shock Mach number Mᵣ",      of: f => f.a.reflected.Mr },
      testTime:      { label: "Test time",                           si: ["ms", MS], of: f => f.a.times.testTime },
      tailoring:     { label: "Interface tailoring", text: true,     of: f => f.a.interaction.tailoring },
      p4ForMs3:      { label: "Driver pressure p₄ for Mₛ = " + DESIGN_MACH, si: ["kPa", 1 / KPA], of: f => lib.facilityDesignP4(f.facility, DESIGN_MACH) },
    },
  };

  function _metric(kind, key) {
    const m = METRICS[kind];
    if (!m || !Object.prototype.hasOwnProperty.call(m, key)) throw new Error("Unknown quantity '" + key + "' for a " + kind + " case.");
    return m[key];
  }
  // The question's own version of the case: a deep copy with `set` applied.
  function caseFor(caseObj, q) {
    const c = JSON.parse(JSON.stringify(caseObj));
    for (const k of Object.keys(q.set || {})) lib.setPath(c, k, q.set[k]);
    return c;
  }
  function expectedAnswer(caseObj, q) {
    if (q.type === "choice" && q.metric == null) return q.answer;
    const f = _facts(caseFor(caseObj, q)), m = _metric(f.c.kind, q.metric), v = m.of(f);
    if (m.text) return v;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("“" + m.label + "” doesn’t exist for this case (for example, there is no shock).");
    return m.si && !f.legacy ? v * m.si[1] : v;
  }
  function unitOf(caseObj, q) {
    if (q.type !== "number") return "";
    const c = lib.normalizeCase(caseObj), m = _metric(c.kind, q.metric);
    return m.si && !(c.gas && typeof c.gas.gamma === "number") ? m.si[0] : "";
  }

  // "pb = 0.75, left.p = 10" <-> { pb: 0.75, "left.p": 10 }. Only numbers the case already has can be changed.
  function parseSet(text, caseObj) {
    const c = lib.normalizeCase(caseObj), out = {};
    for (const part of String(text || "").split(",")) {
      if (!part.trim()) continue;
      const m = /^\s*([A-Za-z0-9_.]+)\s*=\s*(\S+)\s*$/.exec(part);
      if (!m) throw new Error("Write changes as name = value, separated by commas, for example pb = 0.75.");
      let o = c;
      for (const k of m[1].split(".")) o = o != null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;
      if (typeof o !== "number") throw new Error("This case has no number called “" + m[1] + "”.");
      if (!Number.isFinite(Number(m[2]))) throw new Error("“" + m[2] + "” is not a number.");
      out[m[1]] = Number(m[2]);
    }
    return out;
  }
  const formatSet = set => Object.keys(set || {}).map(k => k + " = " + set[k]).join(", ");

  // key: { value, tol } or { choice }. The database's submit_answer applies the same rule.
  function checkAnswer(key, given) {
    if (key.choice != null) return given === key.choice;
    const g = typeof given === "number" ? given : NaN;
    return Number.isFinite(g) && Math.abs(g - key.value) <= key.tol * Math.abs(key.value);
  }

  // Validate, compute the answers, and separate what students may see from what they may not.
  function splitAssignment(caseObj, questions) {
    const c = lib.normalizeCase(caseObj);
    if (!METRICS[c.kind]) throw new Error("Only shock-tube, nozzle and facility cases can be assigned.");
    if (!Array.isArray(questions) || !questions.length || questions.length > LIMITS.questions) throw new Error("An assignment needs 1 to " + LIMITS.questions + " questions.");
    const shown = [], answers = {};
    questions.forEach((q, i) => {
      const where = "Question " + (i + 1) + ": ";
      const prompt = String(q.prompt || "").trim();
      if (!/^[a-z0-9-]{1,40}$/.test(q.id || "") || Object.prototype.hasOwnProperty.call(answers, q.id)) throw new Error(where + "needs its own id.");
      if (!prompt || prompt.length > LIMITS.prompt) throw new Error(where + "needs a text of up to " + LIMITS.prompt + " characters.");
      let value;
      try { value = expectedAnswer(caseObj, q); } catch (e) { throw new Error(where + e.message); }
      const out = { id: q.id, type: q.type, prompt };
      if (q.hint) out.hint = String(q.hint).slice(0, LIMITS.prompt);
      if (q.type === "number") {
        const tol = q.tol == null ? DEFAULT_TOL : q.tol;
        if (!(tol > 0 && tol <= TOL_MAX)) throw new Error(where + "the tolerance must be above 0 and at most " + TOL_MAX * PERCENT + " %.");
        if (typeof value !== "number" || Math.abs(value) < ZERO) throw new Error(where + "the answer is zero, so a relative tolerance can’t check it.");
        out.unit = unitOf(caseObj, q); out.tol = tol;
        answers[q.id] = { value, tol, metric: q.metric, set: q.set || {} };
      } else if (q.type === "choice") {
        const opts = (q.options || []).map(o => ({ value: String(o.value), label: String(o.label || "").trim().slice(0, LIMITS.prompt) }));
        if (opts.length < 2 || opts.length > LIMITS.options || opts.some(o => !o.label) || new Set(opts.map(o => o.value)).size !== opts.length)
          throw new Error(where + "needs 2 to " + LIMITS.options + " different options.");
        if (!opts.some(o => o.value === value)) throw new Error(where + "mark the right option.");
        out.options = opts;
        answers[q.id] = { choice: value };
      } else throw new Error(where + "unknown question type.");
      shown.push(out);
    });
    return { questions: shown, answers };
  }

  // ---------- ready-made modules ----------
  const MODULES = [
    {
      id: "sod", title: "The Sod shock tube", learn: "learn/sod-shock-tube.html",
      instructions: "Run the case and use the plots (switch the exact overlay on). The case is non-dimensional: γ = 1.4 and R = 1.",
      case: { kind: "shocktube", name: "Sod module", gas: { gamma: 1.4 }, left: { rho: 1, u: 0, p: 1 }, right: { rho: 0.125, u: 0, p: 0.1 },
              L: 1, diaphragm: 0.5, bc: "transmissive", numerics: { N: 400, cfl: 0.4, flux: "HLLC" }, tEnd: 0.2 },
      questions: [
        { id: "p-star", type: "number", metric: "pStar", prompt: "What is the pressure p* between the rarefaction and the shock?",
          hint: "Pressure is the same on both sides of the contact surface: look for the plateau in the pressure plot." },
        { id: "contact", type: "choice", prompt: "Which of these jumps across the contact surface?", answer: "rho",
          options: [{ value: "p", label: "Pressure" }, { value: "u", label: "Velocity" }, { value: "rho", label: "Density" }],
          hint: "Compare the three plots at the same x, at the middle one of the density steps." },
        { id: "shock-mach", type: "number", metric: "shockMach", prompt: "What is the Mach number of the shock running into the gas on the right?",
          hint: "The gas ahead is at rest. Use the pressure ratio across the shock, p*/0.1, in the normal-shock relation." },
        { id: "shock-x", type: "number", metric: "shockPosition", prompt: "Where is the shock at t = 0.2?",
          hint: "Read the rightmost jump, or use x = 0.5 + W t with the shock speed W = Mₛ a." },
        { id: "stronger", type: "number", metric: "shockMach", set: { "left.p": 10 }, prompt: "Raise the left pressure to p = 10 and keep everything else. What is the shock Mach number now?",
          hint: "Read the new p* first. You may need a shorter end time to keep the shock inside the tube; p* does not depend on it." },
      ],
    },
    {
      id: "nozzle-sweep", title: "Nozzle back-pressure sweep", learn: "learn/nozzle-flow-regimes.html",
      instructions: "The nozzle has an exit-to-throat area ratio of 2 and reservoir values p₀ = T₀ = 1. Lower the back pressure p_b step by step, run each case to steady state, and watch the regime change.",
      case: { kind: "nozzle", name: "Back-pressure sweep", gas: { gamma: 1.4 }, geometry: { type: "CD", AR: 2, L: 1 },
              p0: 1, T0: 1, pb: 0.97, numerics: { N: 300, cfl: 0.4, flux: "HLLC" }, tEnd: 60 },
      questions: [
        { id: "choke", type: "number", metric: "chokingRatio", prompt: "What is the highest p_b/p₀ for which the nozzle is choked?",
          hint: "At that point the throat just reaches M = 1 and the flow is subsonic again to the exit: use A/A* = 2 on the subsonic branch." },
        { id: "regime", type: "choice", metric: "regime", set: { pb: 0.75 }, prompt: "Set p_b = 0.75. What is the flow in the diverging section?",
          options: [{ value: "subsonic", label: "Subsonic everywhere" }, { value: "shock", label: "Supersonic, then a normal shock, then subsonic" },
                    { value: "supersonic", label: "Supersonic all the way to the exit" }],
          hint: "Look at the Mach-number plot downstream of the throat." },
        { id: "shock-x", type: "number", metric: "xShock", set: { pb: 0.75 }, prompt: "Still at p_b = 0.75: at what x does the shock stand?",
          hint: "Take the middle of the jump in the Mach-number or pressure plot." },
        { id: "mdot", type: "choice", answer: "same", prompt: "Lower p_b from 0.75 to 0.60. What happens to the steady mass flow rate?",
          options: [{ value: "up", label: "It rises" }, { value: "same", label: "It stays the same" }, { value: "down", label: "It falls" }],
          hint: "What fixes the mass flow once the throat is sonic?" },
        { id: "exit-mach", type: "number", metric: "exitMach", set: { pb: 0.09 }, prompt: "Set p_b = 0.09. What is the exit Mach number?",
          hint: "Now there is no shock inside the nozzle: use A/A* = 2 on the supersonic branch." },
      ],
    },
    {
      id: "reflected-shock", title: "Reflected shock and test time", learn: "learn/reflected-shock.html",
      instructions: "A helium driver at 300 K fires into argon at 5 kPa and 300 K. Use the Facility workspace: the wave diagram shows every wave, and the table lists states 1 to 5.",
      case: { kind: "facility", name: "Reflected-shock module", driver: "He", driven: "Ar", thermo: "thermally-perfect",
              p4: 140e3, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6, simulate: true, numerics: { N: 600, cfl: 0.4, flux: "HLLC" } },
      questions: [
        { id: "ms", type: "number", metric: "Ms", prompt: "What is the incident shock Mach number Mₛ?",
          hint: "The shock-tube equation links p₄/p₁ to Mₛ. The workspace solves it for these two gases." },
        { id: "t5", type: "number", metric: "T5", prompt: "What is the temperature T₅ behind the reflected shock?",
          hint: "State 5 is the gas next to the end wall, shocked twice and brought back to rest." },
        { id: "tailoring", type: "choice", metric: "tailoring", prompt: "Is the interface tailored?",
          options: [{ value: "under-tailored", label: "Under-tailored: a shock comes back to the end wall" }, { value: "tailored", label: "Tailored: no wave comes back" },
                    { value: "over-tailored", label: "Over-tailored: an expansion comes back" }],
          hint: "Compare p₅ with the pressure after the reflected shock meets the contact surface." },
        { id: "design", type: "number", metric: "p4ForMs3", prompt: "Which driver pressure p₄ gives Mₛ = 3?",
          hint: "Use “Design p₄”, or raise p₄ until the workspace shows Mₛ = 3." },
        { id: "driver", type: "choice", answer: "lower", prompt: "Swap the helium driver for nitrogen at the same p₄. What happens to Mₛ?",
          options: [{ value: "higher", label: "It rises" }, { value: "same", label: "It stays the same" }, { value: "lower", label: "It falls" }],
          hint: "The driver’s speed of sound sets how fast it can expand." },
      ],
    },
  ];
  const moduleById = id => MODULES.find(m => m.id === id) || null;

  const api = { MODULES, METRICS, LIMITS, DEFAULT_TOL, moduleById, caseFor, parseSet, formatSet, expectedAnswer, unitOf, checkAnswer, splitAssignment };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---------- browser side: the question list ----------
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // opts: { questions, state: { id: { attempts, correct, given } }, maxAttempts, closed (text or null),
  //         onAnswer(question, value) -> Promise<{ attempts, correct, given }> }. Prompts are user text: textContent only.
  function quiz(opts) {
    const list = el("ol", "quiz"), max = opts.maxAttempts || Infinity;
    opts.questions.forEach((q, i) => {
      const item = el("li", "quiz-item"), form = el("form"), status = el("p", "quiz-status"), btn = el("button", "btn", "Check");
      const promptId = "q-" + q.id;
      let st = (opts.state || {})[q.id] || { attempts: 0, correct: false };
      status.setAttribute("role", "status"); form.noValidate = true; btn.type = "submit";
      const prompt = el("p", "quiz-prompt", (i + 1) + ". " + q.prompt); prompt.id = promptId;
      const box = el("div", "quiz-answer");
      const inputs = [];
      if (q.type === "number") {
        const inp = el("input"); inp.type = "text"; inp.inputMode = "decimal"; inp.autocomplete = "off"; inp.setAttribute("aria-labelledby", promptId);
        if (st.given != null) inp.value = String(st.given);
        inputs.push(inp); box.append(inp); if (q.unit) box.append(el("span", "quiz-unit", q.unit)); box.append(btn);
      } else {
        const group = el("div", "quiz-options"); group.setAttribute("role", "radiogroup"); group.setAttribute("aria-labelledby", promptId);
        q.options.forEach(o => {
          const l = el("label"), r = el("input"); r.type = "radio"; r.name = "a"; r.value = o.value; r.checked = st.given === o.value;
          l.append(r, el("span", null, o.label)); group.append(l); inputs.push(r);
        });
        box.classList.add("stack"); box.append(group, btn);
      }
      function render(note) {
        const out = st.attempts >= max, lock = st.correct || out || !!opts.closed;
        inputs.forEach(x => { x.disabled = lock; }); btn.disabled = lock; btn.hidden = lock;
        item.classList.toggle("right", !!st.correct); item.classList.toggle("wrong", !st.correct && st.attempts > 0);
        const left = max === Infinity ? "" : " " + (max - st.attempts) + (max - st.attempts === 1 ? " attempt left." : " attempts left.");
        status.textContent = note ? note : st.correct ? "Right." : st.attempts ? "Not right yet." + (out ? " No attempts left." : left)
          : q.type === "number" ? "Accepted within " + Number((q.tol * PERCENT).toPrecision(3)) + " %." + left : left.trim();
      }
      form.append(prompt, box);
      if (q.hint) { const d = el("details", "quiz-hint"); d.append(el("summary", null, "Hint"), el("p", null, q.hint)); form.append(d); }
      form.append(status); item.append(form); list.append(item);
      form.addEventListener("submit", async ev => {
        ev.preventDefault();
        let value;
        if (q.type === "number") {
          const t = inputs[0].value.trim().replace(/[−–]/g, "-");
          value = t === "" ? NaN : Number(t);
          if (!Number.isFinite(value)) { render("Enter a number, for example 0.303 or 1.2e3 (use a point, not a comma)."); return; }
        } else {
          const r = inputs.find(x => x.checked);
          if (!r) { render("Choose an option."); return; }
          value = r.value;
        }
        btn.disabled = true;
        try { st = await opts.onAnswer(q, value); render(); }
        catch (e) { render(e.message); }
      });
      render();
    });
    return list;
  }

  root.EulerTeach = Object.assign({ quiz }, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
