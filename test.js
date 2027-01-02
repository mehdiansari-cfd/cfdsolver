/* ============================================================
   test.js  —  zero-dependency verification suite
   ------------------------------------------------------------
   Run with:  node test.js
   Uses only Node's built-in `assert`. No test framework, no
   dev-dependencies — consistent with the buildless project rule.

   Checks:
     1. Accuracy    — numerical Sod matches the exact Riemann
                      solution (L1 density error below tolerance).
     2. Positivity  — density and pressure stay > 0 on the
                      strong-shock (1D) and Sedov blast (2D)
                      problems, which stress positivity hardest.
     3. Conservation — total mass and energy are conserved to
                      near machine precision while the waves stay
                      inside a transmissive domain.
     4. Nozzle      — the quasi-1D nozzle loads standalone in Node,
                      the reservoir inlet holds total pressure p0,
                      the choked mass flow matches theory, and the
                      design-point flow matches the isentropic
                      solution.
   ============================================================ */

const assert = require("assert");
const S  = require("./solver");
const G  = require("./gas");
const Z  = require("./nozzle");
const FA = require("./facility");   // pulls in what it needs from ./solver itself
const S2 = require("./solver2d");

let passed = 0;
function check(name, fn) {
  try {
    fn();
    console.log("  ok   " + name);
    passed++;
  } catch (e) {
    console.error("  FAIL " + name);
    console.error("       " + e.message);
    process.exitCode = 1;
  }
}

// ---- helpers ---------------------------------------------------------------

// Integrate a conserved variable over the interior cells (indices 2 .. N+1).
function integrate(arr, N, dx) {
  let sum = 0;
  for (let i = 2; i < N + 2; i++) sum += arr[i];
  return sum * dx;
}

// L1 error between two equal-length arrays, normalized by cell count.
function l1(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

// ---- 1. Accuracy: Sod vs exact Riemann -------------------------------------

console.log("Accuracy (numerical vs exact Riemann):");

check("Sod density L1 error < 5e-3 at N=800", () => {
  const params = {
    N: 800, L: 1.0, gamma: 1.4, cfl: 0.4,
    diaphragm: 0.5, bcType: "transmissive", flux: "HLLC",
    leftState:  { rho: 1.0,   u: 0.0, p: 1.0 },
    rightState: { rho: 0.125, u: 0.0, p: 0.1 }
  };
  let state = S.initState(params);
  state = S.stepUntil(state, 0.2);
  const sol   = S.extract(state);
  const exact = S.exactRiemann(params.leftState, params.rightState,
                               params.gamma, params.diaphragm, 0.2, sol.x);
  assert(exact, "exact Riemann returned null (unexpected vacuum)");
  const err = l1(sol.rho, exact.rho);
  assert(err < 5e-3, "L1 density error " + err.toExponential(3) + " exceeds 5e-3");
});

check("Sod error decreases as the grid is refined", () => {
  const base = {
    L: 1.0, gamma: 1.4, cfl: 0.4, diaphragm: 0.5,
    bcType: "transmissive", flux: "HLLC",
    leftState:  { rho: 1.0,   u: 0.0, p: 1.0 },
    rightState: { rho: 0.125, u: 0.0, p: 0.1 }
  };
  const errAt = N => {
    let s = S.initState(Object.assign({ N }, base));
    s = S.stepUntil(s, 0.2);
    const sol = S.extract(s);
    const ex  = S.exactRiemann(base.leftState, base.rightState, base.gamma, 0.5, 0.2, sol.x);
    return l1(sol.rho, ex.rho);
  };
  const e100 = errAt(100), e400 = errAt(400);
  assert(e400 < e100, "error did not drop from N=100 (" + e100.toExponential(2) +
                      ") to N=400 (" + e400.toExponential(2) + ")");
});

// ---- 2. Positivity ---------------------------------------------------------

console.log("Positivity (density and pressure stay > 0):");

check("1D strong shock keeps rho, p > 0", () => {
  const p = S.PRESETS["Strong shock"];
  const params = {
    N: 400, L: 1.0, gamma: 1.4, cfl: 0.4,
    diaphragm: p.diaphragm, bcType: "transmissive", flux: "HLLC",
    leftState: p.L, rightState: p.R
  };
  let state = S.initState(params);
  state = S.stepUntil(state, p.tEnd);
  const sol = S.extract(state);
  for (let i = 0; i < sol.rho.length; i++) {
    assert(sol.rho[i] > 0 && Number.isFinite(sol.rho[i]), "rho non-positive/NaN at i=" + i);
    assert(sol.p[i]   > 0 && Number.isFinite(sol.p[i]),   "p non-positive/NaN at i=" + i);
  }
});

check("2D Sedov blast keeps rho, p > 0", () => {
  const preset = S2.PRESETS2D["Sedov blast"];
  const params = {
    Nx: 120, Ny: 120, Lx: preset.Lx, Ly: preset.Ly,
    gamma: preset.gamma, cfl: preset.cfl, flux: "HLLC",
    initFn: preset.init
  };
  let state = S2.initState2D(params);
  state = S2.stepUntil2D(state, 0.05);   // short march; the blast stresses positivity immediately
  const sol = S2.extract2D(state);
  for (let k = 0; k < sol.rho.length; k++) {
    assert(sol.rho[k] > 0 && Number.isFinite(sol.rho[k]), "rho non-positive/NaN at k=" + k);
    assert(sol.p[k]   > 0 && Number.isFinite(sol.p[k]),   "p non-positive/NaN at k=" + k);
  }
});

// ---- 3. Conservation -------------------------------------------------------
// A finite-volume scheme is conservative by construction: the only way a
// conserved quantity changes is through the domain boundary fluxes. For the Sod
// problem the boundary gas is at rest (u = 0), so the mass flux (rho*u) and
// energy flux (u(E+p)) through both ends are zero as long as the waves have not
// reached the boundaries. Total mass and energy are therefore conserved to
// machine precision. (Momentum is NOT conserved here — the boundary pressure
// exerts a net impulse — so we deliberately do not assert it.)

console.log("Conservation (mass and energy, transmissive, waves interior):");

check("Sod conserves mass and energy to ~1e-10", () => {
  const params = {
    N: 400, L: 1.0, gamma: 1.4, cfl: 0.4,
    diaphragm: 0.5, bcType: "transmissive", flux: "HLLC",
    leftState:  { rho: 1.0,   u: 0.0, p: 1.0 },
    rightState: { rho: 0.125, u: 0.0, p: 0.1 }
  };
  let state = S.initState(params);
  const m0 = integrate(state.rho, state.N, state.dx);
  const e0 = integrate(state.ene, state.N, state.dx);
  state = S.stepUntil(state, 0.2);       // by t=0.2 the waves are still well inside [0,1]
  const m1 = integrate(state.rho, state.N, state.dx);
  const e1 = integrate(state.ene, state.N, state.dx);
  const dm = Math.abs(m1 - m0) / Math.abs(m0);
  const de = Math.abs(e1 - e0) / Math.abs(e0);
  assert(dm < 1e-10, "mass drift " + dm.toExponential(3) + " exceeds 1e-10");
  assert(de < 1e-10, "energy drift " + de.toExponential(3) + " exceeds 1e-10");
});

// ---- 4. Nozzle -------------------------------------------------------------
// Steady quasi-1D theory (Anderson, Modern Compressible Flow Ch. 5), R = 1:
// a choked nozzle passes mdot = p0 A* sqrt(gamma/T0) (2/(gamma+1))^((gamma+1)/(2(gamma-1))),
// and wherever the flow is shock-free the total pressure stays at p0.

console.log("Nozzle (reservoir inlet, choking, isentropic design point):");

function runNozzle(name) {
  const q = Z.NOZZLE_PRESETS[name];
  let s = Z.initNozzleState(q);
  s = Z.nozzleStepUntil(s, q.tEnd);
  return { q, s, sol: Z.extractNozzle(s) };
}

check("nozzle.js loads in Node without solver globals", () => {
  for (const fn of ["initNozzleState", "nozzleStepUntil", "extractNozzle", "isentropicSolution"]) {
    assert.strictEqual(typeof Z[fn], "function", fn + " not exported");
  }
});

check("Choked CD: inlet total pressure = p0, throat sonic, mdot = choked theory", () => {
  const { q, sol } = runNozzle("Choked CD");
  const g = q.gamma, N = sol.x.length;
  const ptIn = sol.pt[0];
  assert(Math.abs(ptIn - q.p0) / q.p0 < 5e-3, "inlet total pressure " + ptIn.toFixed(4) + " != p0");
  const Mthroat = sol.M[N >> 1];
  assert(Math.abs(Mthroat - 1) < 0.03, "throat Mach " + Mthroat.toFixed(3) + " not sonic");
  const mdotTheory = q.p0 * Math.sqrt(g / q.T0) * Math.pow(2 / (g + 1), (g + 1) / (2 * (g - 1)));
  for (const i of [0, N >> 1, N - 1]) {
    const mdot = sol.rho[i] * sol.u[i] * sol.A[i];
    assert(Math.abs(mdot - mdotTheory) / mdotTheory < 0.01,
           "mdot " + mdot.toFixed(4) + " at i=" + i + " vs theory " + mdotTheory.toFixed(4));
  }
});

check("Full Supersonic CD matches the isentropic solution", () => {
  const { q, s, sol } = runNozzle("Full Supersonic CD");
  const iso = Z.isentropicSolution(s, q.branch);
  const N = sol.x.length;
  for (let i = 0; i < N; i++) {
    assert(Math.abs(sol.M[i] - iso.M[i]) < 0.03, "Mach off by " + Math.abs(sol.M[i] - iso.M[i]).toFixed(3) + " at i=" + i);
    assert(Math.abs(sol.p[i] - iso.p[i]) / iso.p[i] < 0.03, "pressure off by " +
           (100 * Math.abs(sol.p[i] - iso.p[i]) / iso.p[i]).toFixed(1) + "% at i=" + i);
  }
});

// ---- 5. Gas library ---------------------------------------------------------
// Reference values: JANAF / NIST cp at 298.15 K [J/(mol K)], textbook air gamma.

console.log("Gas library (NASA-7 thermo, SI):");

check("cp(298.15 K) matches JANAF for N2, O2, Ar, H2, CO2 to 0.1%", () => {
  const ref = { N2: 29.124, O2: 29.376, Ar: 20.786, H2: 28.836, CO2: 37.135 };
  for (const k of Object.keys(ref)) {
    const g = G.GASES[k], cpMol = g.cp(298.15) * g.W;
    assert(Math.abs(cpMol / ref[k] - 1) < 1e-3, k + " cp = " + cpMol.toFixed(3) + " vs " + ref[k]);
  }
});

check("air: R = 287.05, gamma = 1.400 at 298 K and 1.336 at 1000 K", () => {
  const air = G.GASES.air;
  assert(Math.abs(air.R - 287.05) < 0.05, "R = " + air.R);
  assert(Math.abs(G.gasGamma(air, 298.15) - 1.400) < 1e-3, "gamma(298) = " + G.gasGamma(air, 298.15));
  assert(Math.abs(G.gasGamma(air, 1000) - 1.336) < 2e-3, "gamma(1000) = " + G.gasGamma(air, 1000));
});

check("thermo inverses round-trip: T(e(T)), isentrope, stagnation", () => {
  const air = G.GASES.air;
  for (const T of [120, 300, 1500, 5000, 8000]) {
    assert(Math.abs(G.gasTfromE(air, G.gasE(air, T)) / T - 1) < 1e-9, "T(e) at " + T);
  }
  const st = G.gasStagnation(air, 250, 5e4, 400), back = G.gasStaticFromStagnation(air, st.T0, st.p0, 400);
  assert(Math.abs(back.T - 250) < 1e-6 && Math.abs(back.p / 5e4 - 1) < 1e-9, "stagnation round trip");
});

// ---- 6. Real-gas exact Riemann and numerics -----------------------------------

console.log("Real gases (exact Riemann, thermally perfect, two-gas):");

// Calorically perfect gas with R = 1, cp = 3.5 (gamma = 1.4): the general solver
// must reproduce the closed-form ideal-gas one.
const CPG_TEST = { name: "test", R: 1, cp: () => 3.5, h: T => 3.5 * (T - 298.15), phi: T => 3.5 * Math.log(T / 298.15) };

check("general exact Riemann = ideal-gas exact Riemann on all five presets", () => {
  const x = []; for (let i = 0; i < 400; i++) x.push((i + 0.5) / 400);
  for (const name of Object.keys(S.PRESETS)) {
    const pr = S.PRESETS[name];
    const a = S.exactRiemann(pr.L, pr.R, 1.4, 0.5, pr.tEnd, x);
    const b = S.exactRiemannGas(CPG_TEST, pr.L, CPG_TEST, pr.R, 0.5, pr.tEnd, x);
    for (let i = 0; i < x.length; i++) {
      const d = Math.max(Math.abs(a.rho[i] / b.rho[i] - 1), Math.abs(a.p[i] / b.p[i] - 1));
      assert(d < 5e-5, name + ": rel. difference " + d.toExponential(2) + " at i=" + i);
    }
  }
});

check("calorically perfect air reproduces the normal-shock T2 formula", () => {
  const air = G.gasModel("air", "calorically-perfect"), He = G.gasModel("He");
  const sol = S.riemannGasSolve(He, { p: 20e5, T: 300, u: 0 }, air, { p: 1e4, T: 300, u: 0 });
  const g = G.gasGamma(air, 300), M = sol.right.mach;
  const T2 = 300 * (2 * g * M * M - (g - 1)) * ((g - 1) * M * M + 2) / ((g + 1) * (g + 1) * M * M);
  assert(Math.abs(sol.right.T / T2 - 1) < 1e-6, "T2 " + sol.right.T + " vs " + T2);
});

function runRealGas(P, tEnd) {
  let s = S.initState(P);
  const sum = a => { let t = 0; for (let i = 2; i < P.N + 2; i++) t += a[i]; return t; };
  const m0 = sum(s.rho), e0 = sum(s.ene);
  while (s.t < tEnd) s = S.stepUntil(s, tEnd);
  const sol = S.extract(s);
  const ex = S.exactRiemannGas(P.gasLeft || P.gas, P.leftState, P.gasRight || P.gas, P.rightState, P.diaphragm, tEnd, sol.x);
  let l1 = 0, rmax = 0;
  for (let i = 0; i < P.N; i++) { l1 += Math.abs(sol.rho[i] - ex.rho[i]); rmax = Math.max(rmax, ex.rho[i]); }
  return { err: l1 / P.N / rmax, dm: Math.abs(sum(s.rho) / m0 - 1), de: Math.abs(sum(s.ene) / e0 - 1), sol };
}

check("thermally perfect air shock tube (10 : 1 bar) matches exact, conserves mass & energy", () => {
  const r = runRealGas({ N: 400, L: 1, cfl: 0.4, diaphragm: 0.5, bcType: "transmissive", flux: "HLLC",
                         gas: G.GASES.air, leftState: { p: 10e5, T: 300, u: 0 }, rightState: { p: 1e5, T: 300, u: 0 } }, 6e-4);
  assert(r.err < 5e-3, "L1 rho error " + r.err.toExponential(2));
  assert(r.dm < 1e-10 && r.de < 1e-10, "drift mass " + r.dm.toExponential(1) + " energy " + r.de.toExponential(1));
});

check("two-gas He -> air (Ms ~ 4.1) with every flux matches exact, Y stays in [0, 1]", () => {
  for (const flux of Object.keys(S.FLUXES)) {
    const r = runRealGas({ N: 400, L: 1, cfl: 0.4, diaphragm: 0.5, bcType: "transmissive", flux,
                           gasLeft: G.GASES.He, gasRight: G.GASES.air,
                           leftState: { p: 20e5, T: 300, u: 0 }, rightState: { p: 1e4, T: 300, u: 0 } }, 2e-4);
    assert(r.err < 6e-3, flux + ": L1 rho error " + r.err.toExponential(2));
    assert(r.dm < 1e-10 && r.de < 1e-10, flux + ": conservation drift");
    for (const y of r.sol.Y) assert(y >= 0 && y <= 1, flux + ": Y out of range " + y);
  }
});

// ---- 7. Nozzle: exact quasi-1D in every regime, any gas ----------------------

console.log("Nozzle vs exact quasi-1D theory (all regimes, real gases):");

function nozzleVsExact(name) {
  const q = Z.NOZZLE_PRESETS[name];
  let st = Z.initNozzleState(q);
  while (st.t < q.tEnd) st = Z.nozzleStepUntil(st, q.tEnd);
  const e = Z.extractNozzle(st), ex = Z.quasi1DSolution(st, "auto");
  let dM = 0, dp = 0, xsNum = null, jump = 0;
  for (let i = 0; i < e.x.length; i++) {
    if (i > 0 && e.p[i] - e.p[i - 1] > jump) { jump = e.p[i] - e.p[i - 1]; xsNum = e.x[i]; }
    if (ex.xShock != null && Math.abs(e.x[i] - ex.xShock) < 0.04 * st.L) continue;   // skip the shock itself
    dM = Math.max(dM, Math.abs(e.M[i] - ex.M[i]));
    dp = Math.max(dp, Math.abs(e.p[i] - ex.p[i]) / st.p0);
  }
  return { ex, dM, dp, xsNum, mdotRatio: e.mdot[e.x.length >> 1] / ex.mdot[0], dx: st.dx };
}

check("Normal Shock preset: shock within 2 cells of the exact quasi-1D location", () => {
  const r = nozzleVsExact("Normal Shock");
  assert.strictEqual(r.ex.regime, "shock");
  assert(Math.abs(r.xsNum - r.ex.xShock) < 2 * r.dx, "shock at " + r.xsNum + " vs exact " + r.ex.xShock.toFixed(4));
  assert(r.dM < 0.01 && r.dp < 0.01, "away from the shock: |dM| " + r.dM.toFixed(4) + ", |dp|/p0 " + r.dp.toFixed(4));
});

check("SI air M2 tunnel (thermally perfect): matches exact quasi-1D, mdot to 0.2%", () => {
  const r = nozzleVsExact("Air tunnel M2 (SI)");
  assert.strictEqual(r.ex.regime, "supersonic");
  assert(r.dM < 0.01 && r.dp < 0.005, "|dM| " + r.dM.toFixed(4) + ", |dp|/p0 " + r.dp.toFixed(4));
  assert(Math.abs(r.mdotRatio - 1) < 2e-3, "mdot ratio " + r.mdotRatio);
});

check("tabulated area profile (PCHIP) reproduces the analytic CD nozzle", () => {
  const xs = [], As = [];
  for (let k = 0; k <= 40; k++) { const x = k / 40; xs.push(x); As.push(Z.nozzleArea(x, 1, 2, "CD")); }
  const tab = Z.makeAreaTable(xs, As);
  for (let k = 0; k <= 400; k++) {
    const x = k / 400;
    assert(Math.abs(tab.A(x) - Z.nozzleArea(x, 1, 2, "CD")) < 2e-3, "A mismatch at x=" + x);
  }
});

// ---- 8. Shock-tube facility ------------------------------------------------
// Calorically perfect gases must reproduce the classical closed forms
// (Anderson, Modern Compressible Flow Ch. 7; Gaydon & Hurle 1963); the
// thermally perfect analysis is cross-checked against the two-gas solver.

console.log("Shock-tube facility (classical theory and two-gas simulation):");

check("calorically perfect He -> air: shock-tube equation, p5/p2 and Mr relations hold", () => {
  const He = G.gasModel("He", "calorically-perfect"), air = G.gasModel("air", "calorically-perfect");
  const r = FA.facilityAnalysis({ driver: He, driven: air, p4: 20e5, T4: 300, p1: 5e3, T1: 300, L4: 2, L1: 5 });
  const g1 = G.gasGamma(air, 300), g4 = G.gasGamma(He, 300), a1 = G.gasSound(air, 300), a4 = G.gasSound(He, 300);
  const P = r.p2p1, Ms = r.Ms, Mr = r.reflected.Mr;
  const p4p1 = P * Math.pow(1 - (g4 - 1) * (a1 / a4) * (P - 1) / Math.sqrt(2 * g1 * (2 * g1 + (g1 + 1) * (P - 1))), -2 * g4 / (g4 - 1));
  assert(Math.abs(p4p1 / r.p4p1 - 1) < 1e-6, "p4/p1 " + p4p1 + " vs " + r.p4p1);
  const p5p2 = (((3 * g1 - 1) / (g1 - 1)) * P - 1) / (P + (g1 + 1) / (g1 - 1));
  assert(Math.abs(r.states[5].p / r.states[2].p / p5p2 - 1) < 1e-6, "p5/p2");
  const rhs = Ms / (Ms * Ms - 1) * Math.sqrt(1 + 2 * (g1 - 1) / ((g1 + 1) * (g1 + 1)) * (Ms * Ms - 1) * (g1 + 1 / (Ms * Ms)));
  assert(Math.abs(Mr / (Mr * Mr - 1) / rhs - 1) < 1e-6, "Mr relation");
});

check("facilityDesignP4 inverts the analysis", () => {
  const base = { driver: "He", driven: "air", T4: 300, p1: 5e3, T1: 300, L4: 2, L1: 5 };
  const p4 = FA.facilityDesignP4(base, 3.5);
  assert(Math.abs(FA.facilityAnalysis(Object.assign({}, base, { p4 })).Ms - 3.5) < 1e-6);
});

check("two-gas simulation reproduces t_reflection, p5, T5 and the under-tailored wave", () => {
  const cfg = { driver: "He", driven: "N2", T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 };
  cfg.p4 = FA.facilityDesignP4(cfg, 4.2);
  const a = FA.facilityAnalysis(cfg), P = FA.facilitySimParams(cfg, 600);
  const tW = a.times.shockAtWall, tA = a.interaction.arriveT;
  assert.strictEqual(a.interaction.tailoring, "under-tailored");
  let s = S.initState(P);
  const wall = () => { const k = s.N + 1; return s.eos.prim(s.rho[k], s.mom[k], s.ene[k], s.rY[k]); };
  const hist = [];
  const tStop = tA + 0.3 * (a.expansion.arriveT - tA);
  while (s.t < tStop) { s = S.stepUntil(s, Math.min(tStop, s.t + 2e-5)); const q = wall(); hist.push({ t: s.t, p: q.p, T: q.T }); }
  const p5 = a.states[5].p, T5 = a.states[5].T;
  const tRef = hist.find(h => h.p > 0.5 * (a.states[2].p + p5)).t;
  assert(Math.abs(tRef / tW - 1) < 0.01, "reflection at " + tRef + " vs " + tW);
  const mid = hist.filter(h => h.t > tW + 0.3 * (tA - tW) && h.t < tW + 0.7 * (tA - tW));
  const pm = mid.reduce((acc, h) => acc + h.p, 0) / mid.length, Tm = mid.reduce((acc, h) => acc + h.T, 0) / mid.length;
  assert(Math.abs(pm / p5 - 1) < 0.01, "p5 plateau " + pm + " vs " + p5);
  assert(Math.abs(Tm / T5 - 1) < 0.01, "T5 plateau " + Tm + " vs " + T5);
  // the reflected shock from the contact raises the end-wall pressure afterwards
  assert(hist[hist.length - 1].p > 1.2 * p5, "no pressure rise after the interaction wave");
});

// ---- 9. Case files and the command-line runner --------------------------------

console.log("Case files, CSV and the CLI (node run.js):");

const CASE = require("./case");
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");

check("case validation reports bad input clearly", () => {
  assert.throws(() => CASE.normalizeCase({ kind: "rocket" }), /kind/);
  assert.throws(() => CASE.normalizeCase({ kind: "shocktube", gas: "air", L: 1, diaphragm: 0.5, tEnd: 1e-3,
                                            left: { p: 1e5, u: 0 }, right: { p: 1e5, T: 300, u: 0 } }), /left: 'T'/);
  assert.throws(() => CASE.resolveGas("unobtainium"), /Unknown gas/);
});

check("run.js: sod.json → CSV + summary; --set and --sweep work", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cfd-run-"));
  const summary = JSON.parse(execFileSync(process.execPath, ["run.js", "cases/sod.json", "--out", out, "--quiet", "--set", "numerics.N=200"]));
  assert(summary.L1rhoRelative < 1e-2, "L1 " + summary.L1rhoRelative);
  const csv = fs.readFileSync(path.join(out, "sod.csv"), "utf8").trim().split("\n").filter(l => !l.startsWith("#"));
  assert.strictEqual(csv.length, 201, "200 rows + header");
  assert(/^x,rho,u,p,T,M,a,e,s$/.test(csv[0]), "header " + csv[0]);
  const sweep = execFileSync(process.execPath, ["run.js", "cases/sod.json", "--out", out, "--quiet",
                                                "--set", "numerics.N=100", "--sweep", "numerics.flux=\"HLLC\",\"Rusanov\""]).toString();
  const rows = sweep.trim().split("\n");
  assert.strictEqual(rows.length, 3, sweep);
  assert(fs.existsSync(path.join(out, "sod.sweep.csv")));
});

// ---- 10. Verification tooling: order of accuracy and GCI ---------------------

console.log("Verification (order of accuracy, grid convergence index):");

const V = require("./verify");

check("GCI recovers p = 2 and the exact limit from f = 1 + 0.3 h^2 + 0.05 h^3 (r = 2 and 1.5)", () => {
  const f = h => 1 + 0.3 * h * h + 0.05 * h * h * h;
  for (const r of [2, 1.5]) {
    const g = V.gci3(f(0.01), f(0.01 * r), f(0.01 * r * r), 0.01, 0.01 * r, 0.01 * r * r);
    assert(Math.abs(g.p - 2) < 0.01, "p = " + g.p);
    assert(Math.abs(g.fExt - 1) < 1e-6, "fExt = " + g.fExt);
    assert.strictEqual(g.convergence, "monotone");
  }
});

check("smooth periodic wave: MUSCL + SSP-RK2 reaches 2nd order in L1 (pairwise > 1.8)", () => {
  const o = V.orderStudy("smooth-advection", [50, 100, 200, 400]);
  const last = o.order.L1.pairwise[o.order.L1.pairwise.length - 1];
  assert(last > 1.8, "finest pairwise L1 order " + last.toFixed(3));
});

check("GCI bands contain the exact answer: shock position (nozzle) and rho_2 (real-gas tube)", () => {
  for (const name of ["nozzle-shock-position", "shocktube-plateau"]) {
    const r = V.gciStudy(name, [100, 200, 400]);
    assert(r.referenceInsideBand, name + ": exact " + r.reference + " outside " + r.band.join(" … "));
    assert(r.gci.convergence === "monotone", name + ": " + r.gci.convergence);
  }
});

// ---- 11. Boundary layer: integral turbulent method --------------------------
// Flat plate at low Mach: momentum thickness against the 1/7-power law
// θ = 0.036 x Re_x^-0.2, and Hᵢ settling near its zero-pressure-gradient 1.4.

const BLM = require("./boundary");
console.log("Boundary layer (boundary.js):");

check("flat plate: θ(x) within 15% of the 1/7-power law, Hi → 1.4", () => {
  const n = 400, Lp = 2, ue = 30, Te = 300, rhoe = 1.2, gam = 1.4, Me = ue / Math.sqrt(gam * 287 * Te);
  const x = Array.from({ length: n + 1 }, (_, i) => (i / n) * Lp);
  const r = BLM.integrateBoundaryLayer({ x, ue: x.map(() => ue), Me: x.map(() => Me), rhoe: x.map(() => rhoe),
                                         Te: x.map(() => Te), gamma: x.map(() => gam) });
  const nu = BLM.sutherlandAir(Te) / rhoe;
  for (const i of [n / 4, n / 2, n]) {
    const law = 0.036 * x[i] * Math.pow(ue * x[i] / nu, -0.2);
    assert(Math.abs(r.theta[i] / law - 1) < 0.15, "θ/θ_1/7 at x = " + x[i] + ": " + (r.theta[i] / law).toFixed(3));
  }
  assert(Math.abs(r.Hi[n] - 1.4) < 0.1, "Hi at the end " + r.Hi[n].toFixed(3));
  assert(r.separation.length === 0, "no separation on a flat plate");
});

check("coupled CD nozzle, no shock: converges, δ* > 0, choked mass flow drops", () => {
  const gas = G.gasModel("air"), p0 = 5e5, T0 = 300;
  const prm = { type: "CD", gas, p0, T0, pb: 0.05 * p0, L: 0.3, AR: 2.5, Athroat: 1e-3 };
  const v = BLM.viscousQuasi1D(prm, { geometry: "channel", span: 0.05, N: 150 });
  assert(v.converged, "coupling converged");
  assert(v.deltaStar.every(d => d >= 0) && v.deltaStar[v.deltaStar.length - 1] > 0, "δ* positive");
  const inv = Z.quasi1DSolution(Z.initNozzleState(Object.assign({}, prm, { N: 150 })), "auto");
  assert(v.solution.mdotChoked < inv.mdotChoked, "boundary layer blocks the throat");
});

// ---- 12. Experimental validation: Sajben transonic diffuser -------------------
// NPARC wall-pressure data (validation/sajben). Quasi-1D inviscid flow must
// match the isentropic acceleration upstream of the shock and the recovered
// pressure downstream. It puts the shock too far aft (no boundary-layer
// displacement or separation); the displacement correction must pull the
// weak shock back to within VISC_SHOCK_TOL of the data. The strong shock
// separates the layer, which a direct integral method cannot follow: there it
// must say so (reliable: false) rather than report its shock position as an answer.

console.log("Validation (Sajben diffuser, NPARC data):");

check("Sajben: upstream & recovery match data; inviscid shock aft; displacement correction moves it to the data", () => {
  const SJ = require("./validation/sajben.js");
  const r = SJ.main({ N: 200, write: false, quiet: true, theta0: [0], blN: 150 });
  if (r === null) { console.log("       (data files absent: skipped)"); return; }
  const cellH = 0.13;                                            // two cells at N = 200, in throat heights
  const VISC_SHOCK_TOL = 0.4;                                     // throat heights
  for (const [name, c] of Object.entries(r)) {
    assert(Math.abs(c.shock_xH_computed - c.shock_xH_exactQuasi1D) < cellH, name + ": numerical shock vs exact quasi-1D");
    for (const [w, v] of Object.entries(c.walls)) {
      assert(v.upstream.rmsDeltaP < 0.03, name + "/" + w + ": upstream RMS Δp/p0 " + v.upstream.rmsDeltaP.toFixed(4));
      assert(v.downstream.rmsDeltaP < 0.05, name + "/" + w + ": recovered-flow RMS Δp/p0 " + v.downstream.rmsDeltaP.toFixed(4));
      assert(v.shock_xH_error > 0, name + "/" + w + ": inviscid shock should sit aft of the measured one");
    }
  }
  const weak = r.weak.viscous[0];
  assert(weak.reliable, "weak: attached and matched");
  assert(weak.shock_xH < r.weak.shock_xH_exactQuasi1D, "weak: displacement moves the shock upstream");
  for (const [w, v] of Object.entries(weak.walls))
    assert(Math.abs(v.shock_xH_error) < VISC_SHOCK_TOL, "weak/" + w + ": viscous shock error " + v.shock_xH_error.toFixed(3) + " H");
  assert(!r.strong.viscous[0].reliable && r.strong.viscous[0].separated, "strong: separation flagged, result marked unreliable");
});

// ---- Deep links into the lab (caselink.js) ---------------------------------
console.log("Deep links (caselink.js: ?case= and ?c=):");

const LINK = require("./caselink");

check("?c= round-trips a case (UTF-8 included) and the result passes normalizeCase", () => {
  const sod = JSON.parse(fs.readFileSync(path.join(__dirname, "cases", "sod.json"), "utf8"));
  sod.name = "Sod — ρ, p₄/p₁ test";                       // non-ASCII must survive the round trip
  const href = LINK.caseLinkHref(sod, "../");
  assert(href.startsWith("../lab.html#shocktube&c=") && !href.includes("?"), "the case must sit after the # (never sent to the host): " + href.slice(0, 40));
  const link = LINK.parseCaseLink("", href.slice(href.indexOf("#")));
  assert.deepStrictEqual(LINK.parseCaseLink("?c=" + LINK.encodeCase(sod)), link, "old ?c= links still open");
  assert.strictEqual(LINK.parseCaseLink("", "#nozzle"), null);
  assert.strictEqual(link.source, "inline");
  assert.deepStrictEqual(link.data, sod);
  assert.strictEqual(CASE.normalizeCase(link.data).kind, "shocktube");
  assert.strictEqual(LINK.parseCaseLink(""), null);
  assert.strictEqual(LINK.parseCaseLink("?foo=1"), null);
});

check("?case= accepts only same-site cases/*.json paths", () => {
  assert.deepStrictEqual(LINK.parseCaseLink("?case=cases/sod.json"), { source: "file", path: "cases/sod.json" });
  for (const bad of ["https://evil.example/x.json", "//evil.example/cases/x.json", "cases/../secret.json",
                     "cases/sub/x.json", "/cases/sod.json", "cases/sod.js", "cases/.json", "javascript:alert(1)"])
    assert.throws(() => LINK.parseCaseLink("?case=" + encodeURIComponent(bad)), /cases\//, "accepted " + bad);
  assert.throws(() => LINK.parseCaseLink("?case=cases/sod.json&c=e30"), /not both/);
});

check("malformed or out-of-range linked cases are rejected with a readable message", () => {
  const enc = obj => "?c=" + LINK.encodeCase(obj);
  assert.throws(() => LINK.parseCaseLink("?c="), /empty/);
  assert.throws(() => LINK.parseCaseLink("?c=not*base64"), /base64url/);
  assert.throws(() => LINK.parseCaseLink("?c=" + Buffer.from("{oops").toString("base64url")), /valid JSON/);
  assert.throws(() => LINK.parseCaseLink("?c=" + Buffer.from([0xff, 0xfe]).toString("base64url")), /UTF-8/);
  assert.throws(() => LINK.parseCaseLink(enc([1, 2, 3])), /JSON object/);
  assert.throws(() => LINK.parseCaseLink("?c=" + "A".repeat(LINK.MAX_INLINE_CHARS + 1)), /too large/);
  // decoding succeeds but the case itself is invalid: normalizeCase must refuse it
  const sod = JSON.parse(fs.readFileSync(path.join(__dirname, "cases", "sod.json"), "utf8"));
  const bad = [Object.assign({}, sod, { kind: "rocket" }),
               Object.assign({}, sod, { numerics: { N: 200, cfl: 5 } }),
               Object.assign({}, sod, { left: undefined })];
  for (const c of bad) assert.throws(() => CASE.normalizeCase(LINK.parseCaseLink(enc(c)).data), Error);
});

// ---- Calculator relations (calc.js) ------------------------------------------
console.log("Calculator relations (calc.js, calorically perfect):");

const CALC = require("./calc");
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), what + ": " + a + " vs " + b);

check("isentropic and normal-shock values match Anderson's tables at M = 2, γ = 1.4", () => {
  const is = CALC.isentropic(2, 1.4), ns = CALC.normalShock(2, 1.4);
  const TABLE = 5e-4;     // the tables print four significant figures
  near(is.pp0, 0.1278, TABLE, "p/p0"); near(is.TT0, 0.5556, TABLE, "T/T0"); near(is.rr0, 0.2300, TABLE, "rho/rho0");
  near(is.AAstar, 1.688, TABLE, "A/A*"); near(is.mu, 30.00, TABLE, "Mach angle"); near(is.nu, 26.38, TABLE, "Prandtl-Meyer nu");
  near(ns.p21, 4.5, 1e-12, "p2/p1"); near(ns.r21, 2.667, TABLE, "rho2/rho1"); near(ns.T21, 1.687, TABLE, "T2/T1");
  near(ns.M2, 0.5774, TABLE, "M2"); near(ns.p0ratio, 0.7209, TABLE, "p02/p01"); near(ns.p02p1, 5.640, TABLE, "p02/p1");
  const one = CALC.normalShock(1, 1.4);
  for (const k of ["p21", "r21", "T21", "M2", "p0ratio"]) near(one[k], 1, 1e-12, "M1 = 1 is no shock: " + k);
});

check("inverse relations round-trip, and agree with nozzle.js's area–Mach functions", () => {
  for (const g of [1.1, 1.3, 1.4, 5 / 3]) {
    for (const M of [0.05, 0.3, 0.8, 1.5, 2.5, 6]) {
      const is = CALC.isentropic(M, g);
      near(CALC.machFromAreaRatio(is.AAstar, g, M > 1), M, 1e-9, "M from A/A* (g " + g + ")");
      near(CALC.machFromPressureRatio(is.pp0, g), M, 1e-9, "M from p/p0");
      near(CALC.machFromTemperatureRatio(is.TT0, g), M, 1e-9, "M from T/T0");
      near(is.AAstar, Z.areaMachRelation(M, g), 1e-12, "A/A* vs nozzle.js");
      near(CALC.machFromAreaRatio(is.AAstar, g, M > 1), Z.machFromAreaRatio(is.AAstar, g, M > 1), 1e-6, "inverse vs nozzle.js");
      if (M > 1) near(CALC.machFromShockPressureRatio(CALC.normalShock(M, g).p21, g), M, 1e-12, "M1 from p2/p1");
    }
  }
  assert.throws(() => CALC.normalShock(0.9, 1.4), /M₁ ≥ 1/);
  assert.throws(() => CALC.machFromAreaRatio(0.5, 1.4, true), /A\/A\*/);
  assert.throws(() => CALC.isentropic(2, 1), /γ/);
});

check("calc.js agrees with the real-gas code in the calorically perfect limit", () => {
  const air = G.gasModel("air", "calorically-perfect"), He = G.gasModel("He");
  const g = G.gasGamma(air, 300);
  // moving shock from the exact real-gas Riemann solver
  const sol = S.riemannGasSolve(He, { p: 20e5, T: 300, u: 0 }, air, { p: 1e4, T: 300, u: 0 });
  const ns = CALC.normalShock(sol.right.mach, g);
  near(sol.pStar / 1e4, ns.p21, 1e-6, "p2/p1"); near(sol.right.T / 300, ns.T21, 1e-6, "T2/T1");
  // stagnation state from gas.js
  for (const M of [0.3, 1, 2.5]) {
    const T = 250, u = M * Math.sqrt(g * air.R * T), st = G.gasStagnation(air, T, 1e5, u), is = CALC.isentropic(M, g);
    near(T / st.T0, is.TT0, 1e-6, "T/T0 at M " + M); near(1e5 / st.p0, is.pp0, 1e-6, "p/p0 at M " + M);
  }
});

// ---- Site headers ------------------------------------------------------------
console.log("Third-party scripts:");

check("every script from another site is pinned to an exact version and an integrity hash", () => {
  const fs = require("fs"), path = require("path");
  const pages = ["", "learn", "calculators"].flatMap(d => fs.readdirSync(path.join(__dirname, d)).filter(f => /\.html$/.test(f)).map(f => path.join(d, f)));
  let n = 0;
  for (const p of pages) {
    for (const [tag, src] of fs.readFileSync(path.join(__dirname, p), "utf8").matchAll(/<script[^>]*\ssrc="(https?:[^"]+)"[^>]*>/g)) {
      n++;
      assert(/^https:\/\/unpkg\.com\/(@[\w-]+\/)?[\w-]+@\d+\.\d+\.\d+\//.test(src), p + ": " + src);
      assert(/integrity="sha384-[A-Za-z0-9+/]{64}"/.test(tag) && /crossorigin="anonymous"/.test(tag), p + ": no integrity on " + src);
    }
  }
  assert(n === 6, n + " third-party scripts");
  const acct = fs.readFileSync(path.join(__dirname, "account.js"), "utf8");
  assert(/unpkg\.com\/@supabase\/supabase-js@\d+\.\d+\.\d+\//.test(acct) && /integrity: "sha384-/.test(acct), "account.js");
});

console.log("Accessibility (colours and page structure):");

// WCAG 2.1 contrast ratio between two colours; rgba() is laid over a backdrop first.
const parseColour = c => (c[0] === "#" ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).concat(1) : c.match(/[\d.]+/g).map(Number));
const overlay = (f, b) => [0, 1, 2].map(i => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
const luminance = c => {
  const [r, g, b] = c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };

check("text colours reach 4.5:1 and plot lines 3:1 in both themes, and every colour is a blue, navy or white", () => {
  const css = require("fs").readFileSync(require("path").join(__dirname, "lab.css"), "utf8");
  near(contrast(parseColour("#000000"), parseColour("#ffffff")), 21, 1e-9, "black on white");
  const tokens = re => Object.fromEntries([...re.exec(css)[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6}|rgba\([^)]*\))/g)].map(m => [m[1], m[2]]));
  const light = tokens(/^:root \{([\s\S]*?)\n\}/m), dark = tokens(/^:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/m);
  // Blue and white only: in every token, blue is the strongest channel and red the weakest.
  for (const t of [light, dark]) for (const [k, v] of Object.entries(t)) { const [r, g, b] = parseColour(v); assert(b >= g && g >= r, "--" + k + " is not a blue or white: " + v); }
  for (const [theme, t] of [["light", light], ["dark", dark]]) {
    const c = k => parseColour(t[k]);
    const need = (f, b, min, what) => { const r = contrast(f, b); assert(r >= min, theme + " " + what + ": " + r.toFixed(2)); };
    for (const f of ["ink", "muted", "accent", "accent-2", "ok", "danger"]) {
      for (const b of ["bg", "surface", "surface-2"]) need(c(f), c(b), 4.5, f + " on " + b);
    }
    for (const b of ["bg", "surface"]) need(c("accent"), overlay(c("accent-soft"), c(b)), 4.5, "accent on accent-soft over " + b);
    need(c("danger"), c("danger-bg"), 4.5, "danger on danger-bg");
    for (const b of ["accent", "accent-hi"]) need(c("accent-ink"), c(b), 4.5, "button text on " + b);
    for (const b of ["plot", "stage"]) need(c("tick"), c(b), 4.5, "tick on " + b);
    for (const f of ["series", "ref", "ref2", "data"]) need(c(f), c("plot"), 3, f + " on plot");
    for (const b of ["key", "deep", "tint"]) need(c(b + "-ink"), c(b), 4.5, "text on the " + b + " card");
    for (const f of ["ink", "muted", "accent"]) for (const g of ["glass", "card"]) need(c(f), overlay(c(g), overlay(c("wash-1"), c("bg"))), 4.5, f + " on " + g + " over the darkest wash");
  }
});

check("every page has a language, one main region and a skip link to it", () => {
  const fs = require("fs"), path = require("path");
  const pages = ["", "learn", "calculators"].flatMap(d => fs.readdirSync(path.join(__dirname, d)).filter(f => /\.html$/.test(f)).map(f => path.join(d, f)));
  assert(pages.length >= 28, pages.length + " pages");
  for (const p of pages) {
    const s = fs.readFileSync(path.join(__dirname, p), "utf8"), lab = /^(lab|index2d)\.html$/.test(p);
    assert(/<html lang="en"/.test(s), p + ": lang");
    const mains = s.match(/<main [^>]*id="main"/g) || [];
    assert(lab ? mains.length >= 1 : mains.length === 1, p + ": main");
    // The labs get theirs from labui.js; 404.html has a <base>, so "#main" would leave the page.
    if (!lab && p !== "404.html") assert(/<body>\s*<a class="skip-link" href="#main">/.test(s), p + ": skip link");
    // House style and launch checklist (CLAUDE.md §10): no em dashes, no emoji, an icon every browser can show.
    assert(!/—|&mdash;/.test(s), p + ": em dash");
    assert(!/[\u{1F000}-\u{1FAFF}\u{25B6}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}]/u.test(s), p + ": emoji");
    for (const f of ["favicon.ico", "favicon.svg", "apple-touch-icon.png"]) assert(s.includes(f) && fs.existsSync(path.join(__dirname, f)), p + ": " + f);
  }
  const ui = fs.readFileSync(path.join(__dirname, "labui.js"), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  assert(!/[—▶❚]/.test(ui), "labui.js: em dash or emoji glyph on screen");
});

check("search: titles, descriptions, canonicals, one h1, schema, sitemap and no broken links", () => {
  const fs = require("fs"), path = require("path"), BASE = "https://eulerslab.vercel.app/";
  const read = p => fs.readFileSync(path.join(__dirname, p), "utf8");
  const pages = ["", "learn/", "calculators/"].flatMap(d => fs.readdirSync(path.join(__dirname, d)).filter(f => /\.html$/.test(f)).map(f => d + f));
  const locs = [...read("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]), urls = [], seen = new Set();
  for (const p of pages) {
    const s = read(p), one = re => { const m = s.match(re); return m ? m[1] : ""; };
    const heads = [...s.replace(/<script[\s\S]*?<\/script>/g, "").matchAll(/<h([1-6])[\s>]/g)].map(m => +m[1]);
    assert(heads.filter(l => l === 1).length === 1, p + ": one h1");
    heads.forEach((l, i) => assert(l <= (i ? heads[i - 1] : 0) + 1, p + ": skips to h" + l));
    for (const [, href] of s.replace(/<script(?![^>]*\bsrc=)[\s\S]*?<\/script>/g, "").matchAll(/(?:href|src)="([^"]*)"/g)) {
      if (/^(https?:|data:|mailto:)/.test(href)) continue;
      const c = require("./caselink").parseCaseLink(href.includes("?case=") ? href.split("#")[0].slice(href.indexOf("?")) : "", href.includes("#") ? href.slice(href.indexOf("#")) : "");
      assert(!/lab\.html\?c=/.test(href), p + ": a case must go after the #");     // links into the lab open a valid case
      if (c) require("./case").normalizeCase(c.source === "file" ? JSON.parse(read(c.path)) : c.data);
      const file = href.split(/[?#]/)[0], frag = (href.split("#")[1] || "").split("?")[0], to = file ? path.posix.join(path.posix.dirname(p), file) : p;
      assert(fs.existsSync(path.join(__dirname, to)) && !fs.statSync(path.join(__dirname, to)).isDirectory(), p + ": broken link " + href);
      if (frag && to !== "lab.html" && /\.html$/.test(to)) assert(read(to).includes('id="' + frag + '"'), p + ": no such anchor " + href);
    }
    for (const [tag] of s.matchAll(/<img [^>]*>/g)) assert(/ alt="[^"]+"/.test(tag) && / width=/.test(tag) && / height=/.test(tag), p + ": img alt and size");
    if (/<meta name="robots" content="noindex/.test(s)) continue;
    const url = BASE + p.replace(/(^|\/)index\.html$/, "$1"), title = one(/<title>(.*?)<\/title>/), desc = one(/<meta name="description" content="([^"]*)"/);
    urls.push(url);
    assert(title.length >= 15 && title.length <= 60 && !seen.has(title), p + ": title, " + title.length + " characters");
    assert(desc.length >= 70 && desc.length <= 160 && !seen.has(desc), p + ": description, " + desc.length + " characters");
    seen.add(title).add(desc);
    assert(one(/<link rel="canonical" href="([^"]*)"/) === url && one(/property="og:url" content="([^"]*)"/) === url, p + ": canonical");
    assert(one(/property="og:description" content="([^"]*)"/) === desc && one(/property="og:image" content="([^"]*)"/).startsWith(BASE + "og-image.png"), p + ": sharing tags");
    const ld = [...s.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    assert(ld.length && ld.every(o => o["@context"] === "https://schema.org" && o["@type"]), p + ": schema");
  }
  assert.deepStrictEqual(urls.sort(), locs.sort(), "sitemap.xml lists exactly the indexable pages");
  const checks = (read("test.js").match(/^check\(/gm) || []).length;     // the count the pages quote
  for (const p of ["index.html", "validation.html", "README.md"])
    for (const [, n] of read(p).matchAll(/(\d+) (?:automated tests|checks\b)/g)) assert(+n === checks, p + " says " + n + " checks; there are " + checks);
});

check("quick search: presets match the solver files, links exist, matching finds them", () => {
  const fs = require("fs"), path = require("path"), { ITEMS, PRESETS: listed, find } = require("./search");
  const si = fs.readFileSync(path.join(__dirname, "lab.html"), "utf8").match(/const ST_SI_PRESETS = \{([\s\S]*?)\n\};/)[1];
  const real = { shocktube: Object.keys(require("./solver").PRESETS).concat([...si.matchAll(/^  "([^"]+)":/gm)].map(m => m[1])),
                 nozzle: Object.keys(require("./nozzle").NOZZLE_PRESETS), facility: Object.keys(require("./facility").FACILITY_PRESETS),
                 "2d": Object.keys(require("./solver2d").PRESETS2D) };
  assert.deepStrictEqual(listed, real);
  const modules = Object.values(require("./teaching").MODULES).map(m => m.id);
  for (const { href } of ITEMS) {
    const u = new URL(href, "https://x.test/");
    assert(fs.existsSync(path.join(__dirname, u.pathname)), "no page for " + href);
    if (u.searchParams.has("m")) assert(modules.includes(u.searchParams.get("m")), "no exercise " + href);
  }
  const first = q => (find(q)[0] || {}).title;
  assert(first("sod") === "Sod" && first("choked") === "Choked CD" && first("isen") === "Isentropic flow calculator");
  assert(first("he n2") === "He → N₂, tailored (Ms 3.34)" && first("co2") === "Hot CO₂ (γ(T) matters)" && first("gci") === "Verify");
  assert(find("").length > 5 && !find("zzz").length && !find("sod zzz").length);
});

console.log("Site headers (vercel.json and _headers):");

check("Vercel and Cloudflare send the same security and cache headers", () => {
  const rules = [];
  for (const line of require("fs").readFileSync(require("path").join(__dirname, "_headers"), "utf8").split("\n")) {
    if (!line.trim() || line[0] === "#") continue;
    if (line[0] === "/") { rules.push({ source: line.trim().replace(/\./g, "\\.").replace("*", "(.*)"), headers: [] }); continue; }
    const i = line.indexOf(":");
    rules[rules.length - 1].headers.push({ key: line.slice(0, i).trim(), value: line.slice(i + 1).trim() });
  }
  assert(rules.length > 0 && rules[0].headers.some(h => h.key === "Content-Security-Policy"));
  assert.deepStrictEqual(require("./vercel.json").headers, rules);
});

// ---- Cloud projects (account.js pure helpers) --------------------------------
console.log("Cloud projects (account.js: validating saved cases):");

const ACCT = require("./account");

check("a saved project is a validated case, and only that comes back out", () => {
  const sod = JSON.parse(JSON.stringify(require("./cases/sod.json")));
  const row = ACCT.projectRowFromCase(sod, "  My Sod  ");
  assert(row.name === "My Sod" && row.workspace === "shocktube" && row.case_json.kind === "shocktube", JSON.stringify(row).slice(0, 120));
  assert(ACCT.caseFromProjectRow(row).kind === "shocktube");
  assert(ACCT.projectRowFromCase(sod).name === (sod.name || "shocktube"), "default name");
  // what the database could hand back must still pass normalizeCase before the lab uses it
  for (const bad of [null, {}, { case_json: [1] }, { case_json: { kind: "warp-drive" } }, { workspace: "nozzle", case_json: sod },
                     { case_json: Object.assign({}, sod, { numerics: { N: 100, cfl: 5 } }) }])
    assert.throws(() => ACCT.caseFromProjectRow(bad), Error, JSON.stringify(bad).slice(0, 60));
  assert.throws(() => ACCT.projectRowFromCase([1, 2]), /empty/);
  assert.throws(() => ACCT.projectRowFromCase({ kind: "shocktube" }), Error);
  assert.throws(() => ACCT.projectRowFromCase(sod, "x".repeat(201)), /too long/);
});

check("after sign-in, only same-site pages are allowed as the return address", () => {
  const ok = ["projects.html", "account.html", "lab.html#nozzle", "lab.html?project=1a2b-3c#facility", "learn/sod-shock-tube.html"];
  for (const n of ok) assert(ACCT.safeNext(n) === n, n);
  const bad = ["https://evil.example/", "//evil.example/x.html", "javascript:alert(1)", "../secret.html", "lab.html\nx",
               "/etc/passwd", "lab.html?x=<script>", "", null, "data:text/html,hi", "a..html"];
  for (const n of bad) assert(ACCT.safeNext(n) === "projects.html", String(n));
});

// ---- Teaching modules (teaching.js pure helpers) -----------------------------
console.log("Teaching modules (teaching.js: questions and answers):");

const TEACH = require("./teaching");

check("module answers come from the solver and match the known values", () => {
  const key = id => TEACH.splitAssignment(TEACH.moduleById(id).case, TEACH.moduleById(id).questions).answers;
  const sod = key("sod"), noz = key("nozzle-sweep"), fac = key("reflected-shock");
  near(sod["p-star"].value, 0.30313, 1e-5, "Sod p*");
  near(sod["shock-mach"].value, 1.6556, 1e-4, "Sod shock Mach number");
  near(sod["shock-x"].value, 0.5 + 0.2 * 1.75216, 1e-5, "Sod shock position");
  near(noz.choke.value, 0.9372, 1e-4, "highest choked back pressure at A/A* = 2");
  near(noz["exit-mach"].value, 2.197, 5e-3, "supersonic exit Mach number at A/A* = 2");
  assert(noz.regime.choice === "shock" && fac.tailoring.choice === "over-tailored");
  const F = require("./facility"), c = TEACH.moduleById("reflected-shock").case;
  near(F.facilityAnalysis(Object.assign({}, c, { p4: fac.design.value * 1e3 })).Ms, 3, 1e-6, "Ms at the designed p4");
  // the answers marked by hand
  const mdot = pb => TEACH.expectedAnswer(TEACH.moduleById("nozzle-sweep").case, { type: "number", metric: "mdot", set: { pb } });
  assert(noz.mdot.choice === "same" && Math.abs(mdot(0.75) - mdot(0.6)) < 1e-12);
  assert(fac.driver.choice === "lower" && F.facilityAnalysis(Object.assign({}, c, { driver: "N2" })).Ms < fac.ms.value);
  assert(sod.contact.choice === "rho");
});

check("students never receive the answers, and bad questions are refused", () => {
  for (const m of TEACH.MODULES) {
    const s = TEACH.splitAssignment(m.case, m.questions);
    for (const q of s.questions) {
      assert(Object.keys(q).every(k => ["id", "type", "prompt", "hint", "unit", "tol", "options"].includes(k)), JSON.stringify(q));
      const k = s.answers[q.id];
      assert(TEACH.checkAnswer(k, k.choice != null ? k.choice : k.value), q.id);
      if (k.value != null) assert(TEACH.checkAnswer(k, k.value * 1.019) && !TEACH.checkAnswer(k, k.value * 1.021) && !TEACH.checkAnswer(k, String(k.value)) && !TEACH.checkAnswer(k, NaN));
      else assert(!TEACH.checkAnswer(k, "nope") && !TEACH.checkAnswer(k, null));
    }
  }
  const sod = TEACH.moduleById("sod").case, q = o => [Object.assign({ id: "a", type: "number", metric: "pStar", prompt: "p*?" }, o)];
  assert(TEACH.splitAssignment(sod, q()).questions.length === 1);
  const opts = [{ value: "a", label: "A" }, { value: "b", label: "B" }];
  for (const bad of [[], q({ id: "A b" }), q({ prompt: " " }), q({ metric: "constructor" }), q({ metric: "T5" }), q({ tol: 0.5 }), q({ tol: 0 }), q({ type: "essay" }),
                     q().concat(q()), q({ metric: "uStar", set: { "right.p": 1, "right.rho": 1 } }), q({ type: "choice", metric: undefined, options: opts, answer: "c" }),
                     q({ type: "choice", metric: undefined, options: opts.slice(1), answer: "b" })])
    assert.throws(() => TEACH.splitAssignment(sod, bad), Error, JSON.stringify(bad));
  const page = require("fs").readFileSync(require("path").join(__dirname, "teach.html"), "utf8");
  for (const m of TEACH.MODULES) assert(page.includes('href="' + require("./caselink").caseLinkHref(m.case) + '"') && page.includes("practice.html?m=" + m.id), "teach.html links for " + m.id);
  assert.throws(() => TEACH.expectedAnswer(TEACH.moduleById("nozzle-sweep").case, { type: "number", metric: "xShock" }), /doesn.t exist/);
});

check("changes to a case are read field by field", () => {
  const sod = TEACH.moduleById("sod").case;
  assert.deepStrictEqual(TEACH.parseSet(" left.p = 10, tEnd=1e-1 ", sod), { "left.p": 10, tEnd: 0.1 });
  assert.deepStrictEqual(TEACH.parseSet(TEACH.formatSet({ "left.p": 10 }), sod), { "left.p": 10 });
  assert.deepStrictEqual(TEACH.parseSet("", sod), {});
  for (const bad of ["left.p", "left.q = 1", "left = 1", "left.p = high", "__proto__.x = 1", "constructor = 1", "left.p = 1 = 2"]) assert.throws(() => TEACH.parseSet(bad, sod), Error, bad);
});

check("scores add up, and a student's name can't become a spreadsheet formula", () => {
  const KIT = require("./coursekit");
  const course = { assignments: [{ id: "x", title: "Sod, part 1", questions: [1, 2, 3] }, { id: "y", title: "Nozzle", questions: [1, 2] }],
                   members: [{ student: "a", display_name: "=HYPERLINK(\"evil\")" }, { student: "b", display_name: "Bo" }],
                   submissions: [{ student: "a", assignment_id: "x", correct_count: 2 }, { student: "a", assignment_id: "y", correct_count: 0 }] };
  const r = KIT.scoreTable(course);
  assert(r.total === 5 && r.rows[0].sum === 2 && r.rows[0].cells[1] === 0 && r.rows[1].cells[0] === null);
  assert.strictEqual(KIT.scoresCSV(course), "Student,\"Sod, part 1 (of 3)\",Nozzle (of 2),Total (of 5)\r\n\"'=HYPERLINK(\"\"evil\"\")\",2,0,2\r\nBo,,,0\r\n");
});

// ---- AI assistant (pure logic; the live function is checked by supabase/tests/ai.js) ----
console.log("AI assistant (request checks, prompts and replies):");

const AICORE = require("./supabase/functions/ai-assist/core");
const ASK = { mode: "explain", question: "Why?", case_json: { kind: "shocktube" }, results_summary: { Ms: 1.66 } };
const askWith = extra => Object.assign({}, ASK, extra);

check("the assistant refuses malformed requests and raw field arrays", () => {
  const r = AICORE.checkRequest(askWith({ extra: "dropped", question: "  Why?  " }));
  assert(r.question === "Why?" && !("extra" in r) && r.history.length === 0, JSON.stringify(r));
  for (const bad of [null, [], {}, askWith({ mode: "toString" }), askWith({ question: 5 }), askWith({ question: "x".repeat(2001) }),
                     askWith({ results_summary: null }), askWith({ results_summary: [1] }), askWith({ results_summary: { rho: Array(13).fill(1) } }),
                     askWith({ case_json: { a: { b: { c: { d: { e: { f: {} } } } } } } }), askWith({ case_json: { name: "x".repeat(20001) } }),
                     askWith({ history: [{ role: "system", text: "x" }] }), askWith({ history: Array(7).fill({ role: "user", text: "x" }) })])
    assert.throws(() => AICORE.checkRequest(bad), e => e.badRequest === true, JSON.stringify(bad).slice(0, 70));
});

check("the prompt carries the rules and the summary; replies drop the model's thinking", () => {
  const b = AICORE.geminiBody(AICORE.checkRequest(askWith({ history: [{ role: "user", text: "hi" }, { role: "model", text: "hello" }] })));
  assert(/frozen/.test(b.systemInstruction.parts[0].text) && /Never invent experimental data/.test(b.systemInstruction.parts[0].text));
  assert(b.contents.length === 3 && /"Ms":1.66/.test(b.contents[2].parts[0].text) && /Why\?/.test(b.contents[2].parts[0].text));
  const ok = AICORE.readReply({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "secret", thought: true }, { text: "Hi" }] } }] });
  assert(ok.text === "Hi" && ok.truncated === true);
  for (const none of [null, {}, { promptFeedback: { blockReason: "SAFETY" } }, { candidates: [{ finishReason: "SAFETY" }] }])
    assert(AICORE.readReply(none).blocked === true, JSON.stringify(none));
});

const AST = require("./assistant");
const { runCase: runForAI } = require("./case");

check("the printed report lists every number of the results summary, and no internal objects", () => {
  const { reportRows } = require("./report");
  const run = runForAI({ kind: "nozzle", gas: { gamma: 1.4 }, geometry: { type: "CD", AR: 2, L: 1 }, p0: 1, T0: 1, pb: 0.75, numerics: { N: 60 }, tEnd: 2 });
  const summary = AST.summarizeResults({ case: run.case, sol: run.final, exact: run.exact, t: 2, tEnd: 2 }), rows = reportRows(summary);
  const leaves = o => Object.keys(o).reduce((n, k) => n + (k === "warnings" || o[k] == null ? 0 : typeof o[k] !== "object" || "min" in o[k] ? 1 : leaves(o[k])), 0);
  assert(rows.length === leaves(summary) && rows.length > 15, rows.length + " rows for " + leaves(summary) + " values");
  assert(rows.every(r => r.length === 3 && r.every(c => typeof c === "string" && c && !/object|undefined|NaN/.test(c))), JSON.stringify(rows));
  const shock = rows.find(r => r[0] === "Exact quasi-1D solution" && r[1] === "shock position");
  near(Number(shock[2]), run.exact.xShock, 1e-4, "shock position in the report");
});

check("the results summary quotes the known answers, holds no fields, and passes the server's checks", () => {
  const star = AST.idealStar({ rho: 1, u: 0, p: 1 }, { rho: 0.125, u: 0, p: 0.1 }, 1.4, S.exactRiemann);
  near(star.pStar, 0.30313, 1e-4, "Sod p*"); near(star.uStar, 0.92745, 1e-4, "Sod u*");               // Toro Table 4.2
  const send = (d, q) => { const r = AST.summarizeResults(d);
    AICORE.checkRequest({ mode: "explain", question: q || "", case_json: AST.compactCase(d.case), results_summary: r }); return r; };

  const tube = runForAI(Object.assign(JSON.parse(JSON.stringify(require("./cases/sod.json"))), { numerics: { N: 100, cfl: 0.4, flux: "HLLC" } }));
  const t = send({ case: tube.case, sol: tube.final, exact: tube.exact, riemann: star, t: tube.t, tEnd: tube.case.tEnd });
  assert(t.exactRiemann.leftWave.kind === "rarefaction" && t.exactRiemann.rightWave.kind === "shock" && t.time.finished === "yes", JSON.stringify(t));
  near(t.exactRiemann.rightWave.shockMach, 1.6556, 1e-3, "Sod shock Mach number");

  const noz = runForAI({ kind: "nozzle", gas: { gamma: 1.4 }, geometry: { type: "CD", AR: 2, L: 1 }, p0: 1, T0: 1, pb: 0.75, numerics: { N: 60 }, tEnd: 2 });
  const n = send({ case: noz.case, sol: noz.final, exact: noz.exact, t: 1, tEnd: 2, viscous: { regime: "shock", xShock: 0.7, reliable: false } });
  assert(n.exactQuasi1D.regime === "shock" && n.time.finished === "no" && n.warnings.length === 3, JSON.stringify(n));

  const fac = runForAI({ kind: "facility", driver: "He", driven: "Ar", p4: 5e6, T4: 300, p1: 1e3, T1: 300, L4: 3, L1: 6 });
  const f = send({ case: fac.case, analysis: fac.analysis, t: 0, tEnd: 1 });
  near(f.analysis.state5.T, fac.summary.T5, 1e-3, "T5");
  assert(fac.summary.T5 > 2500 && /dissociate/.test(JSON.stringify(f.warnings)), "warning above 2500 K, T5 = " + fac.summary.T5);
});

check("long area tables are thinned, and the chat history starts on a user turn", () => {
  const x = Array.from({ length: 500 }, (_, i) => i), c = { kind: "nozzle", geometry: { type: "table", x, A: x.map(v => v + 1) }, output: { times: [1] } };
  const k = AST.compactCase(c);
  assert(k.geometry.x.length === 60 && k.geometry.x[0] === 0 && k.geometry.x[59] === 499 && k.geometry.A[59] === 500 && !k.output && c.geometry.x.length === 500);
  const msgs = Array.from({ length: 9 }, (_, i) => ({ role: i % 2 ? "model" : "user", text: "m".repeat(5000) }));
  const h = AST.historyFor(msgs);
  assert(h[0].role === "user" && h.length === 5 && h[0].text.length === AICORE.HISTORY_TEXT_MAX);
});

check("an AI-written case is loaded only if it is well formed, in range and known field by known field", () => {
  const fac = { kind: "facility", name: "He to Ar", driver: "He", driven: "Ar", p4: 1e6, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 };
  const tube = { kind: "shocktube", gas: "air", left: { p: 1e6, T: 300, u: 0 }, right: { p: 1e5, T: 300, u: 0 }, L: 1, diaphragm: 0.5, tEnd: 6e-4 };
  const noz = { kind: "nozzle", gas: { name: "air" }, geometry: { type: "CD", AR: 2, L: 0.5 }, p0: 3e5, T0: 300, pb: 1e5, tEnd: 0.01 };
  const reply = (c, extra) => JSON.stringify(Object.assign({ case: c, targets: null, note: "n" }, extra));
  const w = (o, extra) => Object.assign({}, o, extra);

  for (const c of [fac, tube, noz, w(tube, { gas: undefined, gasLeft: { name: "He" }, gasRight: { name: "air" } }), JSON.parse(JSON.stringify(require("./cases/sod.json")))]) {
    const got = AST.caseFromReply("```json\n" + reply(c) + "\n```").case;
    assert(got.kind === c.kind && AST.describeCase(got).length >= 2 && !/undefined|null|NaN/.test(AST.describeCase(got).join()), JSON.stringify(got));
  }
  const extra = AST.caseFromReply(reply(w(tube, { evil: 1, output: { times: [1] } }))).case;
  assert(!("evil" in extra) && !extra.output.times, "unknown fields are dropped");
  assert(AST.caseFromReply(reply(null)).case === null && AST.caseFromReply(reply(null)).note === "n");

  // "I want T5 = 1500 K": the lab solves for p4, not the model
  const t = AST.caseFromReply(reply(fac, { targets: { T5: 1500 } }));
  near(require("./facility").facilityAnalysis(t.case).states[5].T, 1500, 1e-3, "T5 at the solved p4");
  assert(/^T5 = 1500 K needs p4 = /.test(t.solved), t.solved);
  assert.throws(() => AST.caseFromReply(reply(w(fac, { driver: "CO2" }), { targets: { T5: 90000 } })), /can.t reach/);

  for (const bad of ["", "null", "[]", "sorry", reply([]), reply({ kind: "warp-drive" }), reply(w(fac, { p4: -1 })), reply(w(fac, { p4: 1e3 })),
                     reply(w(fac, { driver: "kryptonite" })), reply(w(fac, { T4: 1e6 })), reply(w(fac, { p1: "5000" })), reply(w(fac, { driver: undefined })),
                     reply(w(tube, { diaphragm: 2 })), reply(w(tube, { tEnd: 100 })), reply(w(tube, { tEnd: -1 })), reply(w(tube, { numerics: { N: 1e7 } })),
                     reply(w(tube, { numerics: { N: 400, cfl: 0.8 } })), reply(w(tube, { numerics: { flux: "constructor" } })), reply(w(tube, { bc: "sticky" })),
                     reply(w(tube, { gas: "__proto__" })), reply(w(noz, { pb: 4e5 })), reply(w(noz, { geometry: { type: "table", x: [0, 1], A: [1, 2] } })), reply(w(noz, { geometry: { AR: 0.5, L: 1 } }))])
    assert.throws(() => AST.caseFromReply(bad), Error, bad.slice(0, 90));
});

// ---- summary ---------------------------------------------------------------

console.log("");
if (process.exitCode) {
  console.error("Some checks failed.");
} else {
  console.log("All " + passed + " checks passed.");
}
