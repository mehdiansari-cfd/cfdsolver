/* ============================================================
   home.js  —  live tiles on the start page (index.html)
   ------------------------------------------------------------
   Every tile runs the lab's own math files; nothing here computes physics.
     Sod shock tube     solver.js    stepUntil against exactRiemann
     Nozzle             nozzle.js    quasi1DSolution at the slider's back pressure
     2D field           solver2d.js  a small run, recorded once and looped
     Shock tube design  facility.js  facilityAnalysis for the chosen driver gas
     Normal shock       calc.js      closed-form relations
   Load after: gas, solver, nozzle, facility, calc, solver2d, site.
   Animations pause off screen, and show their last frame when the
   visitor prefers reduced motion.
   ============================================================ */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const STOPS = [[0, 247, 242, 227], [0.38, 218, 178, 98], [0.72, 173, 88, 62], [1, 50, 34, 30]];   // lab colormap
  const color = f => {
    f = Math.max(0, Math.min(1, f));
    let k = 1; while (k < STOPS.length - 1 && STOPS[k][0] < f) k++;
    const a = STOPS[k - 1], b = STOPS[k], w = (f - a[0]) / (b[0] - a[0]);
    return [0, 1, 2].map(c => Math.round(a[c + 1] + w * (b[c + 1] - a[c + 1])));
  };
  const C = {};
  const readColors = () => {
    const cs = getComputedStyle(root);
    for (const k of ["series", "ref", "grid", "axis", "tick", "ink", "stage", "accent-2"]) C[k] = cs.getPropertyValue("--" + k).trim();
  };
  const FONT = "11px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
  const sig = (v, n) => String(+v.toPrecision(n));

  function fit(cv) {
    const dpr = window.devicePixelRatio || 1, W = Math.max(1, cv.clientWidth), H = Math.max(1, cv.clientHeight);
    const bw = Math.round(W * dpr), bh = Math.round(H * dpr);
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
    const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    return { ctx, W, H };
  }
  // Calls tick(seconds since the last call) every frame while the element is on screen.
  function animate(el, tick) {
    let raf = null, last = null;
    const loop = now => { tick(last === null ? 0 : Math.min(0.1, (now - last) / 1000)); last = now; raf = requestAnimationFrame(loop); };
    new IntersectionObserver(es => {
      const on = es[es.length - 1].isIntersecting;
      if (on && raf === null) { last = null; raf = requestAnimationFrame(loop); }
      if (!on && raf !== null) { cancelAnimationFrame(raf); raf = null; }
    }).observe(el);
  }

  // ---------- Sod shock tube ----------
  const sod = (function () {
    const S = { left: { rho: 1, u: 0, p: 1 }, right: { rho: 0.125, u: 0, p: 0.1 }, gamma: 1.4, x0: 0.5, tEnd: 0.2 };
    const N = 200, RUN_S = 4.5, HOLD_S = 1.4, RHO_LO = 0.08, RHO_HI = 1.05, RHO_AXIS = 1.1;
    const tube = $("tube"), plot = $("plot"), clock = $("clock");
    const off = document.createElement("canvas"); off.width = N; off.height = 1;
    let state, sol, exact, s = 0;
    const sample = () => { sol = extract(state); exact = state.t > 0 ? exactRiemann(S.left, S.right, S.gamma, S.x0, state.t, sol.x) : null; };
    const restart = () => {
      s = 0;
      state = initState({ N, L: 1, gamma: S.gamma, diaphragm: S.x0, leftState: S.left, rightState: S.right, bcType: "transmissive", flux: "HLLC", cfl: 0.4 });
      sample();
    };
    function draw() {
      const t = fit(tube), octx = off.getContext("2d"), img = octx.createImageData(N, 1);
      for (let i = 0; i < N; i++) img.data.set([...color((sol.rho[i] - RHO_LO) / (RHO_HI - RHO_LO)), 255], 4 * i);
      octx.putImageData(img, 0, 0);
      t.ctx.drawImage(off, 0, 0, N, 1, 0, 0, t.W, t.H);
      const { ctx, W, H } = fit(plot), pad = { l: 32, r: 4, t: 8, b: 20 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
      const X = x => pad.l + x * pw, Y = v => pad.t + (1 - v / RHO_AXIS) * ph;
      ctx.font = FONT; ctx.fillStyle = C.tick; ctx.lineWidth = 1; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      for (const v of [0, 0.5, 1]) {
        const y = Math.round(Y(v)) + 0.5;
        ctx.strokeStyle = v ? C.grid : C.axis; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
        ctx.fillText(String(v), pad.l - 7, y);
      }
      ctx.textBaseline = "top";
      [["left", 0], ["center", 0.5], ["right", 1]].forEach(([al, v]) => { ctx.textAlign = al; ctx.fillText(v === 0 ? "x = 0" : String(v), X(v), pad.t + ph + 6); });
      const line = (arr, col, w, dash) => {
        ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.lineJoin = "round"; ctx.beginPath();
        for (let i = 0; i < N; i++) ctx.lineTo(X(sol.x[i]), Y(arr[i]));
        ctx.stroke(); ctx.setLineDash([]);
      };
      if (exact) line(exact.rho, C.ref, 1.25, [4, 3]);
      line(sol.rho, C.series, 2, []);
      let err = 0;
      if (exact) for (let i = 0; i < N; i++) err += Math.abs(sol.rho[i] - exact.rho[i]) / N;
      clock.textContent = "t = " + state.t.toFixed(3) + ", mean density error " + err.toFixed(4);
    }
    const advance = t => { if (t > state.t) { state = stepUntil(state, t); sample(); } };
    return { draw, start() {
      restart();
      if (reduced) { advance(S.tEnd); return draw(); }
      draw();
      animate(plot, dt => { s += dt; if (s > RUN_S + HOLD_S) restart(); else advance(S.tEnd * Math.min(1, s / RUN_S)); draw(); });
    } };
  })();

  // ---------- Nozzle: exact steady flow at the chosen back pressure ----------
  const nozzle = (function () {
    const cv = $("duct"), slider = $("pb"), AR = 2, N = 240, M_MAX = 2.2;
    const TEXT = { subsonic: "Not choked: subsonic everywhere", "choked-subsonic": "Choked, subsonic exit",
                   shock: "Choked, normal shock in the diffuser", supersonic: "Supersonic to the exit" };
    let sol;
    function solve() {
      const pb = +slider.value / 100;
      sol = quasi1DSolution(initNozzleState({ N, L: 1, gamma: 1.4, AR, type: "CD", p0: 1, T0: 1, pb, flux: "HLLC", cfl: 0.4 }));
      $("pbOut").textContent = pb.toFixed(2);
      $("nzRegime").textContent = TEXT[sol.regime] || sol.regime;
      $("nzShock").textContent = sol.xShock == null ? "none" : "x/L = " + sol.xShock.toFixed(3);
      $("nzExit").textContent = sol.M[N - 1].toFixed(2);
      $("nzFlow").textContent = Math.round(100 * sol.mdot[0] / sol.mdotChoked) + "%";
      draw();
    }
    function draw() {
      const { ctx, W, H } = fit(cv), cy = H / 2, half = x => (nozzleArea(x, 1, AR, "CD") / AR) * (H / 2 - 2);
      const wall = sgn => { for (let k = 0; k <= 80; k++) { const x = (sgn < 0 ? k : 80 - k) / 80; ctx.lineTo(x * W, cy + sgn * half(x)); } };
      ctx.save(); ctx.beginPath(); wall(-1); wall(1); ctx.closePath(); ctx.clip();
      for (let i = 0; i < N; i++) { ctx.fillStyle = "rgb(" + color(sol.M[i] / M_MAX) + ")"; ctx.fillRect(i / N * W, 0, W / N + 1, H); }
      if (sol.xShock != null) { ctx.fillStyle = C.ink; ctx.fillRect(sol.xShock * W - 1, 0, 2, H); }
      ctx.restore();
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
      for (const sgn of [-1, 1]) { ctx.beginPath(); wall(sgn); ctx.stroke(); }
    }
    return { draw, start() { slider.addEventListener("input", solve); solve(); } };
  })();

  // ---------- 2D: four-quadrant Riemann problem, solved once in slices, then looped ----------
  const field = (function () {
    const cv = $("field"), P = PRESETS2D["2D Riemann (config 3)"], N = 90, FRAMES = 48, LOOP_S = 5, HOLD_S = 1.5, SLICE_MS = 8;
    const RHO_LO = 0.13, RHO_HI = 1.75, frames = [], off = document.createElement("canvas"); off.width = off.height = N;
    let state = null, s = 0;
    function record() {
      const rho = extract2D(state).rho, img = new ImageData(N, N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) img.data.set([...color((rho[j * N + i] - RHO_LO) / (RHO_HI - RHO_LO)), 255], 4 * ((N - 1 - j) * N + i));
      frames.push(img);
    }
    function compute(ms) {
      const w0 = performance.now();
      while (frames.length < FRAMES && performance.now() - w0 < ms) {
        const target = P.tEnd * frames.length / (FRAMES - 1);
        state = stepUntil2D(state, Math.min(target, state.t + stableDt2D(state)));
        if (state.t >= target * (1 - 1e-9)) record();
      }
    }
    function draw() {
      if (!frames.length) return;
      const k = reduced ? frames.length - 1 : Math.min(frames.length - 1, Math.floor(s / LOOP_S * FRAMES));
      off.getContext("2d").putImageData(frames[k], 0, 0);
      const { ctx, W, H } = fit(cv), q = Math.max(W, H);
      ctx.imageSmoothingQuality = "high"; ctx.drawImage(off, (W - q) / 2, (H - q) / 2, q, q);
    }
    return { draw, start() {
      state = initState2D({ Nx: N, Ny: N, Lx: P.Lx, Ly: P.Ly, gamma: P.gamma, cfl: P.cfl, flux: "HLLC", initFn: P.init });
      record();
      animate(cv, dt => {
        const busy = frames.length < FRAMES;
        if (busy) compute(SLICE_MS);
        if (reduced && !busy) return;
        s += dt; if (s > LOOP_S + HOLD_S) s = 0;
        draw();
      });
    } };
  })();

  // ---------- Reflected-shock tube: x–t diagram for a driver gas ----------
  const facility = (function () {
    const cv = $("xt"), pick = $("driver"), DASH = { shock: [], contact: [6, 4], fan: [2, 3] }, T_AXIS = 1.12;
    const BASE = { driven: "Ar", thermo: "thermally-perfect", p4: 140e3, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 };
    let a;
    function solve() {
      a = facilityAnalysis(Object.assign({ driver: pick.value }, BASE));
      $("fcMs").textContent = a.Ms.toFixed(2);
      $("fcT5").textContent = Math.round(a.states[5].T) + " K";
      $("fcTest").textContent = sig(a.times.testTime * 1e3, 3) + " ms";
      draw();
    }
    function draw() {
      const { ctx, W, H } = fit(cv), b = 18, tMax = T_AXIS * a.times.testEnd, L = BASE.L1 + BASE.L4;
      const X = x => 1 + (x + BASE.L4) / L * (W - 2), Y = t => (H - b) * (1 - t / tMax);
      ctx.fillStyle = C["accent-2"]; ctx.fillRect(W - 5, Y(a.times.testEnd), 5, Y(a.times.shockAtWall) - Y(a.times.testEnd));
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H - b); ctx.clip();
      for (const ln of a.lines) {
        ctx.setLineDash(DASH[ln.kind] || []); ctx.strokeStyle = ln.kind === "shock" ? C.series : C.ref; ctx.lineWidth = ln.kind === "shock" ? 2 : 1.4;
        ctx.beginPath(); for (const q of ln.pts) ctx.lineTo(X(q.x), Y(q.t)); ctx.stroke();
      }
      ctx.restore(); ctx.setLineDash([]);
      ctx.strokeStyle = C.axis; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, H - b + 0.5); ctx.lineTo(W, H - b + 0.5); ctx.stroke();
      ctx.font = FONT; ctx.fillStyle = C.tick; ctx.textBaseline = "top";
      ctx.textAlign = "left"; ctx.fillText("driver", 0, H - b + 5);
      ctx.textAlign = "center"; ctx.fillText("diaphragm", X(0), H - b + 5);
      ctx.textAlign = "right"; ctx.fillText("end wall", W, H - b + 5);
    }
    return { draw, start() { pick.addEventListener("change", solve); solve(); } };
  })();

  // ---------- Normal-shock calculator ----------
  function calculator() {
    const M = parseFloat($("mach").value), ok = M >= 1 && M <= 50;
    const r = ok ? EulerCalc.normalShock(M, 1.4) : null;
    for (const [id, k] of [["cP", "p21"], ["cT", "T21"], ["cM", "M2"], ["cP0", "p0ratio"]]) $(id).textContent = r ? sig(r[k], 4) : "–";
    $("machNote").textContent = ok ? "Air, γ = 1.4" : "Enter a Mach number from 1 to 50.";
  }

  readColors();
  const tiles = [sod, nozzle, field, facility];
  tiles.forEach(t => t.start());
  $("mach").addEventListener("input", calculator); calculator();
  const redraw = () => { readColors(); tiles.forEach(t => t.draw()); };
  window.addEventListener("eulerlab-theme", redraw);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  window.addEventListener("resize", redraw);
})();
