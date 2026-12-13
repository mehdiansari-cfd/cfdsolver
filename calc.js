/* ============================================================
   calc.js: closed-form compressible-flow relations for a
   calorically perfect gas (constant γ), used by calculators/.

     isentropic(M, γ)            T/T₀, p/p₀, ρ/ρ₀, A/A*, Mach angle, Prandtl–Meyer ν
     machFromAreaRatio(A/A*, γ, supersonic)
     machFromPressureRatio(p/p₀, γ), machFromTemperatureRatio(T/T₀, γ)
     normalShock(M₁, γ)          p₂/p₁, ρ₂/ρ₁, T₂/T₁, M₂, p₀₂/p₀₁, p₀₂/p₁
     machFromShockPressureRatio(p₂/p₁, γ)

   References: Anderson, Modern Compressible Flow, 3rd ed., Ch. 3 (normal
   shock, Eqs. 3.51–3.57), Ch. 5 (isentropic relations, area–Mach relation
   Eq. 5.20), Ch. 4 (Prandtl–Meyer function, Eq. 4.44).

   Real gases (γ = γ(T)) are handled by gas.js / solver.js / facility.js;
   test.js checks this file against them in the calorically perfect limit.

   Pure math: no DOM, no dependencies. Everything lives on one global,
   EulerCalc, so no function name can collide with the solver files'
   globals (CLAUDE.md §8.12). CommonJS export for Node.
   ============================================================ */
(function (root) {
  "use strict";

  const BISECT_ITERS = 200;      // bisection to machine precision on [lo, hi]
  const M_MAX = 100;             // upper bracket for supersonic inversions
  const M_MIN = 1e-9;            // lower bracket for subsonic inversions

  function _checkGamma(g) {
    if (!(g > 1)) throw new Error("γ must be greater than 1.");
  }

  // Bisection for f(x) = 0 on [lo, hi]; f(lo) and f(hi) must differ in sign.
  function _bisect(f, lo, hi) {
    let flo = f(lo);
    for (let k = 0; k < BISECT_ITERS; k++) {
      const mid = 0.5 * (lo + hi), fm = f(mid);
      if (fm === 0) return mid;
      if ((fm > 0) === (flo > 0)) { lo = mid; flo = fm; } else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // ---------- Isentropic flow ----------
  // Anderson Eq. 3.28, 3.30, 3.31: stagnation ratios
  function isentropic(M, gamma) {
    _checkGamma(gamma);
    if (!(M >= 0)) throw new Error("Mach number must be ≥ 0.");
    const g = gamma, k = 1 + 0.5 * (g - 1) * M * M;
    const TT0 = 1 / k, pp0 = Math.pow(k, -g / (g - 1)), rr0 = Math.pow(k, -1 / (g - 1));
    const out = { M, gamma: g, TT0, pp0, rr0, AAstar: M > 0 ? areaRatio(M, g) : Infinity };
    // critical (sonic) ratios relative to stagnation, and Mach angle / Prandtl–Meyer for M ≥ 1
    out.TTstar = TT0 * (g + 1) / 2;
    out.ppstar = pp0 * Math.pow((g + 1) / 2, g / (g - 1));
    if (M >= 1) {
      out.mu = Math.asin(1 / M) * 180 / Math.PI;                                   // Mach angle, degrees
      const a = Math.sqrt((g + 1) / (g - 1)), b = Math.sqrt(M * M - 1);
      out.nu = (a * Math.atan(b / a) - Math.atan(b)) * 180 / Math.PI;              // Eq. 4.44, degrees
    } else { out.mu = null; out.nu = null; }
    return out;
  }

  // Anderson Eq. 5.20: area–Mach relation A/A*
  function areaRatio(M, gamma) {
    const g = gamma;
    return Math.pow(2 / (g + 1) * (1 + 0.5 * (g - 1) * M * M), (g + 1) / (2 * (g - 1))) / M;
  }

  function machFromAreaRatio(AAstar, gamma, supersonic) {
    _checkGamma(gamma);
    if (!(AAstar >= 1)) throw new Error("A/A* must be ≥ 1.");
    if (AAstar === 1) return 1;
    const f = M => areaRatio(M, gamma) - AAstar;
    return supersonic ? _bisect(f, 1, M_MAX) : _bisect(f, M_MIN, 1);
  }

  function machFromPressureRatio(pp0, gamma) {
    _checkGamma(gamma);
    if (!(pp0 > 0 && pp0 <= 1)) throw new Error("p/p₀ must be in (0, 1].");
    return Math.sqrt(2 / (gamma - 1) * (Math.pow(pp0, -(gamma - 1) / gamma) - 1));
  }

  function machFromTemperatureRatio(TT0, gamma) {
    _checkGamma(gamma);
    if (!(TT0 > 0 && TT0 <= 1)) throw new Error("T/T₀ must be in (0, 1].");
    return Math.sqrt(2 / (gamma - 1) * (1 / TT0 - 1));
  }

  // ---------- Normal shock ----------
  // Anderson Eqs. 3.51 (M₂), 3.53 (ρ₂/ρ₁), 3.57 (p₂/p₁); p₀₂/p₁ is the Rayleigh pitot formula (Eq. 8.80)
  function normalShock(M1, gamma) {
    _checkGamma(gamma);
    if (!(M1 >= 1)) throw new Error("A normal shock needs M₁ ≥ 1.");
    const g = gamma, m2 = M1 * M1;
    const p21 = 1 + 2 * g / (g + 1) * (m2 - 1);
    const r21 = (g + 1) * m2 / ((g - 1) * m2 + 2);
    const T21 = p21 / r21;
    const M2 = Math.sqrt((1 + 0.5 * (g - 1) * m2) / (g * m2 - 0.5 * (g - 1)));
    const p0ratio = Math.pow(r21, g / (g - 1)) * Math.pow(1 / p21, 1 / (g - 1));
    const p02p1 = Math.pow((g + 1) * (g + 1) * m2 / (4 * g * m2 - 2 * (g - 1)), g / (g - 1)) * (1 - g + 2 * g * m2) / (g + 1);
    return { M1, gamma: g, p21, r21, T21, M2, p0ratio, p02p1, u21: 1 / r21 };
  }

  function machFromShockPressureRatio(p21, gamma) {
    _checkGamma(gamma);
    if (!(p21 >= 1)) throw new Error("p₂/p₁ must be ≥ 1.");
    return Math.sqrt(1 + (gamma + 1) / (2 * gamma) * (p21 - 1));
  }

  const api = { isentropic, areaRatio, machFromAreaRatio, machFromPressureRatio, machFromTemperatureRatio,
                normalShock, machFromShockPressureRatio };
  root.EulerCalc = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
