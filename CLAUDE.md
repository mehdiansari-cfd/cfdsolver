# CLAUDE.md

Project guidance for a compressible Euler CFD laboratory supporting **1D shock tube, quasi-1D nozzle, shock-tube facility design, and 2D Cartesian** finite-volume simulations, with real gases in SI units, case files, a CLI runner and verification tooling. This file orients Claude when reading, modifying, or extending the codebase.

The numerical framework follows the structure laid out in *Write Your First CFD Solver* by Tom-Robin Teschner (CFD.University, 2024), realized here as a browser-based JavaScript port. When in doubt about a method's intent, that book — together with Toro's *Riemann Solvers* and Anderson's *Modern Compressible Flow* — is the canonical reference.

---

## 0. The hard rule: this project is buildless and dependency-free

**Do not add a build step, bundler, package manager install, transpile step, or framework migration.** This is the single most important constraint.

- The start page (`index.html`) is static HTML that loads only `lab.css`, `gas.js` and `solver.js` (its hero runs a live Sod tube). The lab pages (`lab.html`, `index2d.html`) load React, ReactDOM, and Babel-standalone from a CDN (exact versions pinned), then `labui.js` and the solver `.js` files, then render. Open the HTML in a browser and it runs. There is no `npm install`, no `node_modules` in the runtime path, no CMake, no webpack/vite.
- The math (`gas.js`, `solver.js`, `nozzle.js`, `facility.js`, `verify.js`, `solver2d.js`) and the driver layer (`case.js`) are plain JavaScript with **no third-party libraries** (only each other). Each file exposes browser globals *and* a CommonJS `module.exports` so it can be `require`d from Node for headless runs and tests.
- The test suite (`test.js`), the CLI (`run.js`) and `validation/` use **only Node's built-in modules**. No test framework, no dev-dependencies.
- If a dependency ever seems genuinely warranted, **flag it and make the case first** — the default answer is "keep it vanilla." See `CONTRIBUTING.md`.

Everything below assumes this constraint.

---

## 1. What this project is

A second-order, explicit, finite-volume solver for the compressible Euler equations on Cartesian grids, with an interactive browser UI.

**Equations solved:**
```
∂U/∂t + ∇·F(U) = H
```

- **1D conserved state:** `U = [ρ, ρu, E]ᵀ`, flux `F = [ρu, ρu² + p, u(E+p)]ᵀ`
- **2D conserved state:** `U = [ρ, ρu, ρv, E]ᵀ`, fluxes `F` (x-direction) and `G` (y-direction)
- **Closure (1D):** ideal gas `p = ρRT` with an equation-of-state adapter (§3): the legacy non-dimensional γ-law (`p = (γ−1)(E − ½ρu²)`, R = 1), or a `gas.js` model in SI — calorically perfect (cₚ fixed) or thermally perfect (cₚ(T) from NASA-7 polynomials, so γ = γ(T)) — or two gases with a transported mass fraction Y (row `ρY`). T is recovered from e by Newton iteration.
- **Closure (2D):** non-dimensional γ-law only.
- **Source term `H`:** zero for the shock tube and the 2D solver. The **quasi-1D nozzle** (`nozzle.js`) adds a geometric area source `H = -(1/A)(dA/dx)·[ρu, ρu², u(E+p)]`. That is the only source term in the codebase.
- **Inviscid solvers.** No viscous terms in any time-marching solver, no reactions. The one viscous model is `boundary.js`: a turbulent integral boundary layer whose displacement thickness is coupled to the *exact steady* quasi-1D solution (A_eff = A − δ*), never to `nozzleStepUntil`. Gas composition is **frozen** (no dissociation): fine to ~2500 K, increasingly wrong above.

The solver is meant to be educationally clear first, optimized second. Favor readability over micro-optimization unless a measurable hot path is identified (the 2D inner loop is the one place where reusing preallocated buffers matters — see §3).

---

## 2. Solver framework

Every operation belongs to one of three phases. **Preserve this separation** when editing or adding features.

### Pre-processing (runs once)
1. Read parameters (from the UI, a params object, or a JSON case via `case.js`); resolve gas names to `gas.js` models
2. Allocate memory (ghosted arrays)
3. Build the mesh / area profile
4. Initialize the solution (`initState` / `initNozzleState` / `initState2D`)

### Solving (time loop — `stepUntil` / `nozzleStepUntil` / `stepUntil2D`)
1. Prepare solution update (compute stable Δt from CFL)
2. Solve equations
   - Reconstruct states at faces (MUSCL + minmod)
   - Compute fluxes; solve the Riemann problem at each face
   - Integrate in time (SSP-RK2), adding the nozzle source term where applicable
3. Update boundary conditions (ghost cells)
4. Per-step post-processing (extract fields for the UI, advance tracer particles)
5. Check stop condition

### Post-processing (runs once)
1. Extract final primitive + derived fields (`extract` / `extractNozzle` / `extract2D`)
2. Render (canvas fields and plots); optionally write CSV / JSON — see §9.

If a feature doesn't fit cleanly into one of these slots, that's a signal to re-think where it belongs.

---

## 3. Code organization

### Actual file layout
```
eulerslab/
├── index.html      Start page: static HTML, live Sod hero (gas.js + solver.js), links into the lab; redirects old index.html#tab links
├── lab.html        1D UI: shock tube, nozzle, facility, verify workspaces (React via Babel-standalone, canvas)
├── index2d.html    2D UI: heatmap + line-outs along movable cuts
├── 404.html        Not-found page (shared site header/footer); see §13
├── config.js       Public site config + feature flags (accounts, AI), all off; see §13
├── vercel.json     CSP / cache headers for the main site (Vercel); see §13
├── _headers        The same headers for Cloudflare Pages; see §13
├── site.js         Static-page theme toggle; validation / about / privacy / terms / contact .html; see §13
├── search.js       Quick search on every page (Ctrl+K): presets, tutorials, calculators; see §13
├── favicon.svg     The mark: an x–t diagram (fan, contact, shock). favicon.ico and apple-touch-icon.png are
│                   the same picture for Safari, search results and phone home screens
├── labui.js        Shared UI layer: Player (time-budgeted compute + playback), canvas
│                   plots, controls. Plain JS + React.createElement, no math, no JSX
├── lab.css         Shared stylesheet: light + dark colour tokens on :root (canvases read them via LabUI.THEME)
├── gas.js          Gas models in SI: NASA-7 thermo, mixtures, T(e)/T(h), isentropes, stagnation
├── solver.js       1D Euler math: EOS adapters, fluxes, MUSCL, SSP-RK2, exact Riemann (ideal + real gas)
├── nozzle.js       Quasi-1D nozzle math: area source, PCHIP area tables, reservoir + back-pressure
│                   BCs, exact quasi-1D solution (incl. a forced shock position). Reuses solver.js's flux machinery.
├── boundary.js     Turbulent integral boundary layer (Head/Green, Ludwieg–Tillmann) + displacement
│                   coupling with quasi1DSolution; generator form for time-sliced browser runs
├── facility.js     Shock-tube facility analysis (incident/reflected shock, tailoring, test time)
├── case.js         Driver layer: JSON cases → params → run → CSV. Shared by the UI and run.js
├── calc.js         Closed-form constant-γ isentropic and normal-shock relations (calculator pages only)
├── home.js         Live tiles on the start page (Sod, nozzle, 2D, x–t, normal shock)
├── report.js       Printable report of a 1D run (browser print dialog → PDF)
├── teaching.js     Teaching modules: questions, answers computed by the solver, question list UI; see §13
├── run.js          Headless CLI: node run.js case.json [--set] [--sweep] [--area]
├── verify.js       Order-of-accuracy studies, Celik et al. GCI; runs as generators
├── solver2d.js     2D Cartesian Euler: 2D-aware HLLC/HLL/Roe/Rusanov, MUSCL, SSP-RK2
├── cases/          Example case files
├── validation/     Sajben diffuser comparison with the unmodified NPARC data (never edit or invent data)
├── test.js         Zero-dependency Node verification suite
└── docs/           Screenshot/GIF capture guide, suggested repo metadata, source of og-image.png
```

**Separation of concerns (do not break this):** the `.js` math files know nothing about the DOM; the HTML files know nothing about HLLC. They communicate through plain JS globals (and CommonJS exports for Node). Browser load order: `labui.js`, then **`gas.js → solver.js → nozzle.js → boundary.js → facility.js → case.js → verify.js`**; each file uses the globals of the ones before it. In Node every file `require`s what it needs through a guarded `if (typeof X === "undefined" && typeof require === "function") { var … }` block at its top (§8.9). `solver2d.js` is self-contained.

**Equation-of-state adapters (`solver.js`).** Every 1D flux / RHS function takes an `eos` argument that is either a **number γ** (legacy non-dimensional path — keep it bit-identical; `test.js` and the presets depend on it) or an adapter from `idealEos(γ)`, `gasEos(gas)` or `binaryEos(gasA, gasB)` exposing `prim(ρ, ρu, E, ρY) → {u, p, a, T, gamma, R}` and `cons(ρ, u, p, Y)`. Never compute `p` from `E` with a γ formula outside the adapters. `labui.js` is UI-only: the pages hand its `Player` plain callbacks (`init`, `advance` = `stepUntil*`, `stableDt`, `record`, `check`), so it never touches the equations. Shared UI code lives there as plain JS (not JSX) because Babel-standalone can't fetch external JSX over `file://`.

Keep the time-stepping loop visible and linear, top-to-bottom like prose. Helper functions are fine; deep class hierarchies are not. This is the book's deliberately flat style, kept for the same pedagogical reason.

### Named constants, not raw literals
There is no C++-style `enum` here. Scheme, flux, and BC selections are **string constants** dispatched through lookup tables:

```js
const FLUXES = { HLLC: hllc, HLL: hll, Roe: roe, Rusanov: rusanov };   // solver.js
// BCs: "transmissive" | "reflective" (1D); nozzle: reservoir inlet + back-pressure exit
// nozzle types: "convergent" | "divergent" | "CD"
```

Compare against these named strings, never a raw index. When adding a scheme, register it in the relevant `FLUXES` / `FLUXES2D` table rather than branching on integers.

### Data structures
- **1D** (`solver.js`, `nozzle.js`): separate parallel arrays `rho`, `mom`, `ene`, each length `N + 4` (**two ghost cells per side**; interior is indices `2 … N+1`). This is simpler in JS than an array-of-triples and keeps the inner loop flat.
- **2D** (`solver2d.js`): flat `Float64Array`s of length `(Nx+4)·(Ny+4)`, indexed `j*(Nx+4) + i`. All slope/flux/RHS buffers are **allocated once in `initState2D` and reused** every step — this keeps the JS engine off the heap during the time loop and makes 200² interactive. Do not allocate inside the 2D time loop.

---

## 4. Numerical methods

### Spatial reconstruction (cell-centered → face-reconstructed)
- **Piecewise constant (1st-order Godunov):** `ϕ_face = ϕ_cell`. Robust, cheap, smears discontinuities. It is the implicit fallback at boundary-adjacent cells (the MUSCL stencil is clipped there via the ghost cells).
- **MUSCL (2nd-order, the shipped default):** piecewise-linear reconstruction with a **minmod** slope limiter. `minmod(a, b)` returns 0 on sign change, else the smaller-magnitude argument. Slopes are limited component-wise on the conserved variables.

**Hard rule:** MUSCL without a limiter is unstable for discontinuous flows (Godunov's theorem — linear higher-order schemes are not monotone). Any higher-order reconstruction must be paired with a TVD limiter. Only **minmod** is currently shipped; superbee, van Albada, MC, and van Leer are valid extensions.

### Riemann solver (consolidating left/right face states into a single flux)
Four are shipped and selectable at runtime from the UI dropdown (`FLUXES` / `FLUXES2D`); the **default is HLLC**:
- **HLLC** (HLL + Contact wave) — sharp on contact discontinuities; the default and what most production compressible solvers use. Toro Ch. 10.
- **HLL** — two-wave estimate; robust, smears contacts.
- **Roe** — linearized on the Roe-averaged state, with a Harten entropy fix on the genuinely nonlinear fields. Toro Ch. 11.
- **Rusanov / local Lax-Friedrichs** — one-wave, maximally dissipative; the debugging safety net. When a new feature breaks, regressing to Rusanov clarifies whether the issue is in the Riemann solver or elsewhere.

`solver2d.js` extends these to 2D by carrying the tangential momentum as a passive scalar across the wave pattern (rotational invariance of the Euler equations makes this exact for axis-aligned faces).

### Time integration
- **Default: SSP-RK2** (two-stage, strong-stability-preserving; Shu-Osher). SSP is required because MUSCL is in the spatial reconstruction — plain RK can violate TVD.
- **CFL limit:** ~1.0 in theory for explicit + linear advection; ~0.5 in practice for nonlinear Euler with MUSCL+limiter. Use **CFL ≤ 0.4** as the default for new cases. Divergence sets in around CFL ≈ 0.58 for Sod with MUSCL.

### Adaptive timestep
Recompute every step: `Δt = CFL · Δx / maxᵢ(|uᵢ| + aᵢ)` in 1D, `Δt = CFL · min(Δx, Δy) / max(|u| + |v| + a)` in 2D. The max wavespeed must be recomputed each step — local conditions change as shocks form. (See pitfall §8.6.)

---

## 5. Boundary conditions

Three primitive types, everything else is built from these:
- **Periodic:** wrap-around.
- **Dirichlet:** prescribe value at boundary.
- **Neumann:** prescribe gradient (most commonly zero, giving `ϕ_B = ϕ_neighbor`).

Composite conditions in this codebase:

| BC type             | Where | Normal vel. | Tangential vel. | ρ, p, E |
|---------------------|-------|-------------|-----------------|---------|
| Transmissive (open) | 1D shock tube, all 2D walls | Neumann | Neumann | Neumann |
| Periodic            | 1D shock tube (`"periodic"`) | wrap | wrap | wrap |
| Reflective / inviscid wall | 1D shock tube option | Dirichlet (0) | Neumann | Neumann |
| Reservoir inlet     | nozzle | extrapolated from interior | — | isentropic from `(p₀, T₀)` |
| Back-pressure / supersonic outlet | nozzle | Neumann | — | `p_b` (subsonic) or full extrapolation (supersonic) |

Reflective walls: copy the conserved state from the interior cell and **negate the normal momentum component**; tangential momentum is copied as-is. With ghost cells, mirror across the boundary index. For 2D, south/north treat y-momentum as normal, east/west treat x-momentum as normal.

The nozzle inlet closes the subsonic boundary by extrapolating the velocity from the first interior cell and fixing T and p from the stagnation state (`T = T₀ − u²/2c_p`, isentropic p), which holds total pressure at exactly p₀. Do not swap this for the simple-wave invariant `u + 2a/(γ−1) = 2a₀/(γ−1)`: that is an unsteady-expansion relation and bleeds ~γ·M·p₀ of total pressure, so the nozzle never chokes; the exit switches between imposed back pressure and full extrapolation based on the local exit Mach. See `nozzle.js` (`applyNozzleInletBC` / `applyNozzleExitBC`).

---

## 6. From 1D to 2D — what actually changes

The 2D solver is structurally the same as 1D. Three concrete differences:

### 6.1 State vector grows
1D `U = [ρ, ρu, E]` → 2D `U = [ρ, ρu, ρv, E]`. `E = p/(γ−1) + ½ρ(u² + v²)`.

### 6.2 Two flux vectors
```
F = [ρu, ρu²+p, ρuv, u(E+p)]      G = [ρv, ρuv, ρv²+p, v(E+p)]
∂U/∂t + (F̃_{i+½,j} − F̃_{i−½,j})/Δx + (G̃_{i,j+½} − G̃_{i,j−½})/Δy = 0
```
Apply the 1D Riemann solver **dimension by dimension**: solve the x-Riemann problem with `u` as the normal velocity, then the y-Riemann problem with `v`. The flux formulas don't change; just feed them the correct normal/tangential velocities.

### 6.3 An extra loop everywhere
Every 1D `for i` gains a `for j`. Reconstruction, flux assembly, time update, BC application, output — all gain a y-loop, and allocations gain a dimension. See pitfall §8.7 (index swapping).

---

## 7. Test cases

Every change to numerics or boundary handling must reproduce these before merging. A subset is automated in `test.js` (§ Validation in the README); the rest are available as UI presets.

### 1D verification (shock tube)

| Case | Initial state (left / right) | t_end | What to check |
|------|------------------------------|-------|---------------|
| **Sod** | (1, 0, 1) / (0.125, 0, 0.1) | 0.20 | Rarefaction + contact + shock. Compare against the exact Riemann solver for ρ, u, p, e. |
| **Lax** | (0.445, 0.698, 3.528) / (0.5, 0, 0.571) | 0.16 | Robustness with non-zero initial velocity. |
| **123 problem** | (1, −2, 0.4) / (1, 2, 0.4) | 0.15 | Near-vacuum at center — positivity-failing schemes crash. |
| **Strong shock** | (1, 0, 1000) / (1, 0, 0.01) | 0.012 | Very strong shock; CFL robustness and positivity. |
| **Blast wave** | (1, 0, 0.01) / (1, 0, 100) | 0.035 | Mirrored strong shock. |

The exact Sod solution is implemented (`exactRiemann`, Toro Ch. 4) and used both as the UI's dashed overlay and as the accuracy check in `test.js`.

### Real gases and two gases
`exactRiemannGas` must reproduce `exactRiemann` for a calorically perfect R = 1, cₚ = 3.5 gas (all five presets, 5×10⁻⁵), and the calorically perfect limit must reproduce the closed-form normal-shock relations. Numerics: thermally perfect air and two-gas He → air vs exact, with every flux, conserving mass and energy.

### Nozzle verification
The `NOZZLE_PRESETS` (six non-dimensional regimes plus two SI cases) are compared against `quasi1DSolution` — the exact steady quasi-1D solution for any gas, including the normal-shock position. The total-pressure plot dropping across a shock is the key qualitative check.

### Facility verification
In the calorically perfect limit `facilityAnalysis` must reproduce the shock-tube equation, p₅/p₂ and the Mr–Mₛ relation (Gaydon & Hurle; Anderson Ch. 7) to 10⁻⁶; the two-gas simulation must match the reflection time, p₅ and T₅ to < 1%.

### 2D verification

| Case | Setup | What to check |
|------|-------|---------------|
| **Sod-radial** | circular diaphragm at r = 0.4 | Radial symmetry preserved; anisotropy is a numerical artifact. |
| **2D Riemann (config 3)** | Lax–Liu four-quadrant | Shock-vortex interaction. |
| **Sedov blast** | point energy deposition, ambient p = 10⁻⁴ | Positivity at extreme ratios. |
| **Kelvin–Helmholtz** | shear layer with small perturbation | Sensitive to numerical dissipation; good scheme comparator. |

### Convergence study and GCI (`verify.js`, Verify tab)
**Design order must be measured on a smooth problem**: the periodic density wave (`"smooth-advection"`) reaches L1 order ≈ 1.9 (2 by design; minmod clips extrema, so L∞ ≈ 1.3). Sod converges at L1 ≈ 0.85 for *any* scheme because of its discontinuities — it is a correctness check, not an order test. Solution verification uses the three-grid GCI of Celik et al. (2008); `test.js` checks that the GCI bands contain the exact answer for the nozzle shock position and the real-gas plateau density.

### Experimental validation
`validation/sajben.js` compares the quasi-1D nozzle with the Sajben diffuser wall pressures (unmodified NPARC files in `validation/sajben/data/`). Expected: RMS Δ(p/p₀) ≈ 0.02 ahead of the shock and ≤ 0.035 in the recovered flow; the inviscid shock lies 1.0–1.8 H* **aft** of the measured one (no boundary layer / separation). That is a model limit, not a bug, and must not be "tuned away". With the boundary-layer displacement correction (`config.json` → `boundaryLayer`) the weak shock moves to 1.54 H* (measured 1.35–1.49) for every inlet θ₀ swept. The strong case separates and is reported `reliable: false`. θ₀ is not in the data: sweep it, never fit it. `test.js` checks these. Never edit the data files or commit invented or "representative" experimental numbers.

---

## 8. Common pitfalls

If you suspect a bug, check these first.

1. **MUSCL without a limiter diverges** on any discontinuity. Godunov's theorem, not a bug.
2. **CFL > 0.5 with explicit time + nonlinear flux** is unsafe. Divergence around CFL ≈ 0.58 for Sod. Upgrade to a higher-order SSP scheme if you need bigger steps.
3. **Division-by-zero in ratios/limiters** on flat regions. Keep the `ε` floors (`Math.max(p, 1e-12)` etc. appear throughout the wave-speed and sound-speed calculations).
4. **Negative pressure/density** in star regions of HLLC for very strong shocks. Detection + fallback to HLL/Rusanov is the standard mitigation. The strong-shock and Sedov cases in `test.js` guard this.
5. **Wrong ghost-cell sign for reflective walls.** Tangential momentum is **copied**; only the **normal** component negates. Getting this wrong tunnels flow through walls or spawns spurious vorticity.
6. **Forgetting to recompute Δt each step.** A Δt fixed from the initial condition violates CFL once shocks form.
7. **In 2D, swapping x and y indices** in nested loops (especially flux assembly and the flat `j*(Nx+4)+i` indexing). Output looks plausible but is wrong. Test 2D against a known 1D solution by collapsing one direction first.
8. **Allocating inside the 2D time loop.** The buffers in `initState2D` are reused deliberately; new allocations each step tank performance.
9. **Loading `nozzle.js` before `solver.js` in the browser.** It reuses solver globals and will throw `ReferenceError` otherwise, so script order matters. In Node, `nozzle.js` `require`s `./solver` itself (the `var` block at its top). Only alias solver.js *function declarations* there, and only with `var`: `const` would collide with the browser globals, and so would `var FLUXES`, because solver.js declares `FLUXES` with `const` (nozzle.js reads it through `_fluxTable()` instead). Load both pages in a browser after touching this block.
10. **Assuming `extract`/`extract2D` return ghosted arrays.** They return interior-only fields for display; the raw ghosted state lives on the state object (`rho`/`mom`/`ene`).
11. **Assuming ρe = p/(γ−1) with a gas model.** SI energies carry an enthalpy reference offset (e(298 K) = −RT). Roe's entropy-wave eigenvector needs dE/dρ|ₚ = u²/2 + (h − cₚT), and its species wave de/dY|ρ,ₚ; dropping them made Roe blow up. Any new flux must work through `eos.prim`.
12. **`const` name collisions across browser scripts.** All page scripts share one global lexical scope: a top-level `const` reused in two files (or `var X` where another file has `const X`) kills the page with a SyntaxError. Give module constants distinctive names; alias only *function declarations* with `var`. Load both pages in a browser after adding a file.
13. **Mutating arrays that the UI memoises.** `PlotCard` memoises on array identity; append by building a new array (`concat`), never `push` into one already passed to a plot.
14. **Two-gas interface blip.** Conservative multi-gas schemes produce a few-percent spurious pressure oscillation where the driver/driven interface is smeared (Abgrall 1996). It is a known artefact, documented in the UI; don't "fix" it by tuning, and don't mistake it for a tailoring wave.
15. **Frozen chemistry.** Above ~2500 K real gases dissociate; the frozen gas models over-predict T. The UI warns; presets stay below it.
16. **Viscous–inviscid coupling with a shock.** Iterating δ* ↔ the inviscid flow directly locks into a limit cycle, because the shock position is hypersensitive to the downstream area. `viscousQuasi1D` therefore bisects on the shock position (`quasi1DSolution(state, { shockAt })`) and inserts the shock as an exact jump in the boundary-layer edge data, so δ* moves continuously with x_s. Once the layer separates, p_exit(x_s) is not monotone and the result is grid- and θ₀-dependent. Such runs come back `reliable: false` and must be shown as such, never quoted as predictions.

---

## 9. Output and post-processing

File output is **CSV and JSON only**, and lives outside the math files: the UI writes case files and CSV through `case.js` + `labui.js` download helpers; `run.js` writes field CSVs, reference-solution CSVs, probe histories, sweep tables and summary JSON.
- **1D (`lab.html`):** a canvas "inside the tube" strip (density / schlieren / pressure / Mach) plus canvas line plots (ρ, u, p, e and derived M, T, s, a), with the exact/isentropic reference drawn as a dashed overlay. Playback advects Lagrangian tracer particles. The nozzle adds ṁ(x) and a steady-state convergence (residual) plot.
- **2D (`index2d.html`):** a canvas heatmap (density / schlieren / pressure / Mach) rendered via `ImageData`, plus line-outs along two cuts the user places by clicking.
- **Runs are recorded and replayable.** `LabUI.Player` computes in ~10 ms slices per animation frame (never blocking the page), records a frame each time the solution passes the next multiple of `t_end / maxFrames`, and plays them back at a steady rate with a scrubbable timeline. It never clips a step to land on a frame time — that would add a sliver step per frame.
- For headless/batch work, `require` the solver from Node and read the arrays from `extract*` directly (see the README's Programmatic API and `test.js`).

New export formats belong in `case.js` / the UI layer, not the math files.

---

## 10. Style and conventions

- **No build, no dependencies** (see §0). Math files stay plain script JavaScript (ES2015+ syntax is fine: `const`, arrows, generators — but no `import`/`export`, no transpile) with browser-global + CommonJS dual export.
- **Variable naming:** physical quantities use their symbols (`rho`, `u`, `v`, `p`, `E`, `gamma`, `cfl`); loop indices `i, j, k`; wave speeds `SL, SR, sStar`. Readers of Toro/Teschner should be able to scan the code.
- **Comments** point at the *equation reference* (`// Toro Eq. 10.37: contact speed`) rather than restating the code.
- **Magic numbers:** every numerical constant gets a name (`gamma`, `cfl`, `eps = 1e-8/1e-12`). No bare floats mid-expression.
- **UI:** React via Babel-standalone, function components with hooks. Keep the workspace layout (left sidebar with the workspaces, title, transport bar, stage, summary cards, plot grid, parameter rail on the right). **The look is strictly blue and white** (navy for the darkest blocks): no other hue anywhere, including warnings, errors, series colours and the field colormap; `test.js` checks that every token is a blue, navy or white. Tell things apart by lightness, dash, marker or a label, never by hue. Cards are solid white and rounded, on a pale-blue page; each screen has one filled blue card (`--key`) and one navy card (`--deep`), with big, light figures. **A little glass:** the sidebar, rail, transport bar, site header, drawers and dialogs are translucent (`--glass`), and only those with content moving behind them blur it (`--blur`). Cards stay solid and the desktop sidebar and rail unblurred: see-through cards and extra blur made nozzle runs about 4 times slower without a GPU. After adding an effect, time a long nozzle run against `main`. There is a solid fallback, and it is off for reduced transparency. A blurred panel traps `position: fixed` children, so drawers are rendered beside the sidebar, not in it. Corners tighten as things nest (`--r-lg` 24, `--r-md` 16, `--r-sm` 11). **Column charts** (`LabUI.ColumnChart`, and `columns()` in `docs/tile-figures.js`) have rounded columns from zero, one filled, with its value in a label; they show computed or measured numbers only. In `lab.css`: `.bento` is the grid, `.tile` with `.w2/.w3/.w4` (columns), `.h2` (rows) and `.key` (the one filled tile per page). **A tile holds something real**: a live run, a control, a computed figure, numbers with their source; never an icon with a slogan. The start page's live tiles are in `home.js` (it calls the math files, it computes no physics); the still figures on `learn/`, `calculators/` and `teach.html` come from `node docs/tile-figures.js`. Long-form text sits in one reading tile (`.prose`). System sans-serif UI text with tabular figures (mono only for code and axis ticks), a system serif (`--font-text`) for long-form reading, sentence-case labels. **Avoid the generic AI-made look:** no pill badges or status dots, purple or decorative gradients on cards (the field colormap is data; the page's two soft blue shapes are what the glass blurs), hover-lift cards, pill-shaped buttons, icon grids, rows of identical cards, tinted callouts with a coloured left bar, slogan headings, em dashes, emoji (or characters phones draw as emoji, such as ▶: use an inline SVG), stock or AI-made photos, invented reviews or counts, scroll effects, or custom cursors. Say what a thing does, with real numbers. Two themes, chosen in the Settings drawer (gear in the sidebar) or the site header: blue and white (the default for everyone) and navy (`data-theme="dark"`; `LabUI.setTheme`, remembered in `localStorage["eulerlab-theme"]`). Every colour is a token in `lab.css`, defined for both. **Canvases never hard-code colours**: they draw with `LabUI.THEME`, which `readTheme()` fills from those tokens, and `useCanvas` redraws on a theme switch. Fields keep the white → blue → navy colormap in both themes (stops in `labui.js`, `home.js`, `docs/og-image.html` and `.colorbar-ramp`); markers drawn on a field need a white and a navy edge to show on both ends. **Accessibility:** text tokens keep 4.5:1 contrast and plot lines 3:1 in both themes (`test.js` checks); every canvas needs an `aria-label` (`role="img"`, or `probeSlider` for a 1D field view); dialogs use `useDialogFocus`; global shortcuts never take Enter or Space from a focused control; every static page starts with a skip link to `<main id="main" tabindex="-1">`. **Phones (≤ 860 px):** results come first. The control rail turns into a bottom sheet opened by the floating "Parameters" button (`RailSheetToggle` in `labui.js`, `body.rail-open`), inputs use 16 px text (no iOS focus zoom), and canvases take pointer events with `touch-action: pan-y`, so a sideways drag probes while vertical swipes scroll. The labs load their scripts at the end of `<body>`, after the static intro, so text shows while Babel downloads; on small screens 2D presets start at 100² cells (`presetN`). **Cache-busting:** local `.js` / `.css` links carry `?v=YYYYMMDD`; bump it in all three pages whenever one of those files changes, or phones keep stale copies. Numerical solution = solid accent line, analytical reference = dashed grey, in every plot. Draw plots and fields on `<canvas>` (not SVG) so per-frame updates stay cheap. The pages register a **classic** JSX runtime preset (`react-classic`) so Babel-standalone emits `React.createElement` — do not switch to the automatic runtime, which emits an ES-module `import` a non-module page can't resolve.

---

## 11. Extension roadmap

Already shipped: HLL, HLLC, Roe, Rusanov; SSP-RK2; the quasi-1D nozzle with area source; the 2D Cartesian solver. Remaining ideas, roughly by effort:

- [ ] Additional limiters (superbee, van Albada, MC, van Leer) — add to the reconstruction, keep them TVD.
- [ ] SSP-RK3 time integration; verify temporal order on a smooth problem.
- [ ] WENO5 reconstruction. Needs a lower-order fallback for the two boundary-adjacent cells. Significantly more involved.
- [ ] Reflective / periodic / inflow BCs for the 2D module (currently transmissive only).
- [ ] More nozzle source terms (cylindrical/spherical 1D reuse the same geometric-source machinery).
- [x] Real gases (calorically / thermally perfect), SI units, two-gas shock tubes.
- [x] Case files, CSV export, headless CLI with sweeps.
- [x] Order-of-accuracy studies and GCI.
- [x] Shock-tube facility analysis.
- [x] Sajben experimental comparison (NPARC data).
- [x] Boundary-layer displacement correction for quasi-1D (integral turbulent layer; weak Sajben shock to within 0.2 H*).
- [ ] Separated shock / boundary-layer interaction (inverse or quasi-simultaneous integral coupling); wall friction in the core.
- [ ] Equilibrium / finite-rate chemistry (frozen composition only today).
- [ ] Fanno (friction) and Rayleigh (heat addition) source terms.
- [ ] Quasi-conservative two-gas formulation (removes the interface blip).
- [ ] Nozzle design outputs (thrust, Isp, C_F), back-pressure ramps, MOC contours.
- [ ] Adaptive mesh refinement (AMR). Major rewrite; only after the above are solid.
- [ ] Viscous terms (Navier–Stokes). Separate diffusive flux; more restrictive CFL.

When implementing any of these, add the corresponding test/preset before merging, and keep it buildless.

---

## 12. When in doubt

The books are the reference for the framework, equations, and conventions; the constraints in §0 are the reference for *how* to implement. If a request conflicts with either, surface the conflict rather than silently going either way. Examples:

- "Add a 4th-order scheme without a limiter." → flag; Godunov's theorem.
- "Use CFL = 1.5 to speed things up." → flag; explicit schemes have a hard stability limit.
- "Add a bundler / npm build / TypeScript compile / a charting library." → flag; this project is buildless and dependency-free by design (§0).
- "Implement a finite-element solver in this file." → flag; this codebase is FVM by design.

The goal is a clear, correct, extensible lab — not the most features, not the cleverest code. Optimize for the reader.

---

## 13. Website layer

The lab is becoming a public website (`PRODUCT-PLAN.md`: phases, site map, backend design). That work sits **on top of** everything above and never changes it.

- **The lab is presented as browser-only** (the owner's decision, January 2027). Don't mention running it locally, Node or the command line on the site, in the lab or in the README's user sections. `run.js` and `test.js` stay as development tools.
- **The math files don't change for website reasons.** `gas.js`, `solver.js`, `nozzle.js`, `boundary.js`, `facility.js`, `verify.js`, `solver2d.js` and `case.js` are off-limits for site work. If a feature seems to need a change there, stop and ask. (A pure helper in `case.js`, such as `summarizeResults`, is the only planned exception, and only after asking.)
- **Progressive enhancement.** Every page must still run a simulation when the user is logged out, when the backend is down and when it is opened over `file://`. Accounts and AI are add-ons.
- **Files:**
  - `config.js`: public config and feature flags, as one frozen global `EULERLAB_CONFIG` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ACCOUNTS_ENABLED`, `AI_ENABLED`, all empty or `false` until their phase). No page loads it yet.
  - `404.html`: not-found page. Its `<base>` points at the site root, because the host serves it for missing URLs at any depth.
  - `vercel.json` and `_headers`: the same CSP, security headers and cache rules, for **Vercel** (the main site, `eulerslab.vercel.app`, deployed from `main`) and Cloudflare Pages. Change both together; `test.js` checks that they match. `vercel.json` holds headers and the two redirects that add the final slash to `/learn` and `/calculators` (without it their relative links break): never a build step. The CSP allows only what the pages use today. When a phase adds an origin (Supabase, the AI endpoint, analytics), widen the CSP **in the same commit**, by that origin only.
  - GitHub Pages serves the `gh-pages` branch: one small redirect page per site page, plus a `404.html` that forwards the rest, all to the main site. Never point Pages back at `main`. When the domain changes, change it there too.
  - `site.js`: the static pages' theme toggle (`<button data-theme-toggle>`); it fires a `eulerlab-theme` event after each switch so a canvas can redraw. Each page keeps the tiny inline pre-paint theme bootstrap in its `<head>`.
  - Static pages: `validation.html` (the trust page; numbers come from the README/test suite, never invented), `about.html` (+ `CITATION.cff`), `privacy.html` and `terms.html` (**drafts**, marked as not legally reviewed; they must describe what the site actually does today), `contact.html` (GitHub issues only; no email address published).
  - Shared site chrome: static pages copy one header/footer markup (`.site-head`, `.site-nav`, `.site-foot`, `.wrap`), styled in `lab.css`. Long-form pages put their text in `<article class="prose">` (with `.eq`, `.callout`, `.table-wrap`). The lab pages keep their React `TopBar`.
  - `search.js` (global `EulerSearch`): the quick search on every page (Ctrl+K, or a `[data-search]` button). Its list is fixed: add new pages to `PAGES`; `PRESETS` must equal the solver files' preset names (`test.js` checks). Presets open as `lab.html?preset=<name>#<workspace>`, or without a reload through the `eulerlab-preset` event. `LabUI.notify(text)` shows a short confirmation; `useExit` in `labui.js` lets drawers animate out. All motion is under 200 ms and off for reduced motion. No component library (Kobra was considered and declined, January 2027: it needs a build step and its source can't be public).
  - Cases linked from pages must finish quickly in the browser: `cases/sajben-*-quick.json` (200 cells, 20 ms) are the linked versions of the full Sajben cases.
  - `caselink.js`: deep links into the lab. `lab.html?case=cases/<name>.json` (same-site `cases/*.json` only) or `lab.html#<kind>&c=<base64url JSON>` (works over `file://`). The case goes after the `#` so it never reaches the web host (the privacy page promises this); old `?c=` links are still read. It only decodes; the lab always validates the result with `normalizeCase`. Loads after `verify.js`. Build links with `CaseLink.caseLinkHref(case, prefix)`.
  - `learn/`: static tutorials (index + one page per topic) using `../` links. Every worked-example number is computed from the math files (or a closed form cross-checked against them), never typed from memory. "Open in lab" buttons are `#<kind>&c=` links built with `caseLinkHref` from cases that pass `normalizeCase`; regenerate them if a case changes.
  - `calculators/`: static calculator pages (index, normal shock, isentropic, shock tube). The constant-γ ones use `calc.js` (one global, `EulerCalc`; closed-form isentropic and normal-shock relations, tested in `test.js` against Anderson's tables and against the real-gas code); the shock-tube one loads `gas.js → solver.js → facility.js` and calls `facilityAnalysis` / `facilityDesignP4`, exactly like the Facility workspace. Each builds its lab link with `caseLinkHref` from the current inputs.
  - `teaching.js` (global `EulerTeach`): teaching modules (`MODULES`: a case plus questions) and answer checking. **Numeric answers are computed** from the exact solutions through `METRICS`, never typed in; a choice answer marked by hand needs a check in `test.js`. `splitAssignment` separates what students may see from the answers. Question text is user text: `textContent` only. `teach.html` (static, for instructors) and `practice.html?m=<id>` (noindex; checks in the browser, stores nothing) need no account and work over `file://`. The case links in `teach.html` come from `caseLinkHref(module.case)`: regenerate them if a module's case changes.
  - **Search and sharing:** every indexable page carries a meta description, a canonical URL, Open Graph / Twitter tags pointing at `og-image.png` (drawn by `docs/og-image.html`, which says how to rebuild it; bump its `?v=` in every page afterwards), and JSON-LD (WebSite, WebApplication, Article or CollectionPage). The base URL is `https://eulerslab.vercel.app/` until a domain is bought; then change it in every page, `sitemap.xml` and `robots.txt` together. A new page needs this head block and a `sitemap.xml` entry (`test.js` checks titles ≤ 60 and descriptions ≤ 160 characters, canonicals, one H1, heading order, schema, links and the sitemap). Account, course, practice and draft pages stay `noindex`. Search Console steps and the backlink plan: `docs/SEO.md`. The labs keep a static intro inside `#root` (React replaces it) plus `<noscript>` text.
  - `supabase/`: `config.jsonc` (local stack only), `migrations/` (schema + RLS; never edit an applied migration, add a new one) and `tests/rls.js` (cross-user access checks against a **local** stack: `npx supabase@3.6.0 start`, then `node supabase/tests/rls.js`). Any new table gets RLS and new checks in `rls.js` in the same PR. Users must never be able to change `plan` or another user's rows.
  - Courses (`supabase/migrations/20270101000000_courses.sql`): students never read `answer_keys` and never write `submissions`; `submit_answer` grades with the same rule as `checkAnswer` in `teaching.js` (change both together). Published questions are fixed. Instructors see the name a student chose, answers and scores, never emails or projects. After a change run `node supabase/tests/courses.js` (local stack).
  - `account.js`: the **only** file that talks to Supabase (global `EulerAccount`). It loads `@supabase/supabase-js@2.120.0` from unpkg with an SRI hash, and only when `ACCOUNTS_ENABLED` is on, a URL and anon key are set, and the page isn't on `file://`. Otherwise it loads nothing. Every case saved or opened goes through `normalizeCase` (`projectRowFromCase` / `caseFromProjectRow`). Post-sign-in redirects go through `safeNext` (same-site `.html` paths only). To upgrade the client, change the version and the SRI hash together.
  - `login.html`, `account.html`, `projects.html`: noindex account pages. Insert user text (project names) with `textContent`, never `innerHTML`.
  - `courses.html` (list, create, `?join=<code>`), `course.html?id=` (instructor: invite link, assignments, scores, CSV; student: their assignments), `assign.html?course=` (build an assignment from a module, a saved project or a case file) and `assignment.html?id=` (the student's page; a preview with the answers for the instructor): noindex, need accounts. They share `coursekit.js` (global `EulerCourse`: sign-in gate, DOM helper, score table, CSV) and reach the server only through `account.js`.
  - Lab cloud features: `labui.js` has `AccountButton`, `CloudCaseDialog` and `useAccountUser` (UI only, through `EulerAccount`). `lab.html` adds Save to cloud / Open from cloud and `?project=<uuid>` links. With accounts off, both labs must look exactly as they do without accounts. **Turning accounts on:** set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `ACCOUNTS_ENABLED` in `config.js`, and in the same commit add that Supabase origin (only that one) to `connect-src` in `vercel.json` and `_headers`.
  - `supabase/functions/ai-assist/`: the only code that calls Gemini with our key. `core.js` (global `EulerAICore`) is the one source for prompts, request checks and reply parsing, shared by the function, the browser and `test.js`: never copy a prompt elsewhere. The quota is taken by the SQL function `take_ai_quota` in one statement; only the service role may call it. Never log or store question or answer text. After a change run `node supabase/tests/ai.js` (local stack, fake Gemini).
  - `assistant.js`: the only browser file that calls `ai-assist` (global `EulerAssistant`). Off unless `AI_ENABLED` **and** accounts are on. `summarizeResults` builds the short scalar summary, the only results ever sent: never send field arrays. Each 1D workspace fills `aiContext.current` with the **solved** setup and the frame on screen. **An AI-written case is untrusted:** it reaches the lab only through `caseFromReply` (`normalizeCase` + physical ranges + known fields only) and only when the user presses “Load in the lab”. A wanted T₅ or Mₛ is solved with `facilityAnalysis`, never taken from the model. `labui.js` has the `AssistantPanel` (UI only; `only="tutor"` locks it to hints when the lab is opened with `?assignment=<uuid>`, which a student can sidestep in another tab, so never call scores exam-proof); answers are plain text, rendered as React text. With AI off, the lab must look exactly as it does without it. Two routes: signed in, through `ai-assist`; or the user's own Gemini key, kept in `localStorage["eulerlab-gemini-key"]` and sent only to Google from the browser (the one reason `generativelanguage.googleapis.com` is in `connect-src`). **Turning AI on:** first turn accounts on, `db push`, set the secrets with a **paid-tier** key and deploy the function (`supabase/README.md`), get the privacy and terms drafts reviewed, then set `AI_ENABLED`.
- **CDN scripts carry integrity hashes.** React, ReactDOM and Babel in the labs are pinned with SRI (`test.js` checks). To upgrade one, change the version and its hash together. See `SECURITY.md`.
  - Phase 6 (Pro) is **not on sale**. `pricing.html` is a noindex draft that nothing links to; never put a price, a checkout or an ad on the site until the user has decided them and moved off Vercel's non-commercial plan. Pro is decided on the server only: `take_ai_quota_by_plan` reads `profiles.plan`, which only the service role can change. The printed report (`report.js`) is free and stays in the browser.
- **The one flagged dependency.** Accounts (Phase 2) need the Supabase JS client. It loads from a CDN with an **exact pinned version**, in `account.js` only. No npm, no bundler, no build step. Raise it with the user before adding it (§0).
- **Secrets never reach the browser or the repo.**
  - The Supabase URL and **anon** key are public by design (Row Level Security protects the data), so they may sit in `config.js`.
  - The `service_role` key and the Gemini key never appear in any committed file. The Gemini key lives in Supabase Edge Function secrets (`supabase secrets set`); for local work it goes in `supabase/.env.local`.
  - `.gitignore` covers `.env*`, `supabase/.temp` and `supabase/.branches`. Never commit around it.
- **Content pages are real HTML.** Tutorial and calculator text is static markup in the page, never rendered by React/Babel, so search engines can read it. Keep `?v=YYYYMMDD` cache-busting on every local `.js` / `.css` link (§10).
- **`node test.js` stays green** after every commit. New pure logic (e.g. validating an AI-generated case) gets Node-built-ins-only tests.
