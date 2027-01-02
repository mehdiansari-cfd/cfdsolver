/* ============================================================
   labui.js  —  shared UI layer for the lab pages
   ------------------------------------------------------------
   UI only: knows nothing about fluxes or the Euler equations. The
   pages hand it plain callbacks (init / advance / record) and arrays.

   Plain JavaScript with React.createElement (no JSX), so it loads
   with a normal <script src> — also from file:// — after React.

   Exposes window.LabUI:
     Player            playback engine: computes in time-budgeted
                       slices per animation frame (the page never
                       freezes), records frames, and plays them back
                       at a steady rate with a scrubbable timeline
     drawPlot          canvas line plot (numerical + dashed reference)
     colormap, CMAP    white → blue → navy LUT
     fmt, niceTicks    number formatting / axis ticks
     useCanvas         HiDPI canvas + ResizeObserver redraw hook
     useSmoothRange    axis range that grows at once, shrinks gently
     components        NumField, SelectField, Section, Segmented,
                       PlotCard, Transport, TopBar (the sidebar), PageHead,
                       SummaryCard, ColumnChart, HelpDrawer, Colorbar, Probe
   ============================================================ */
(function () {
  "use strict";
  const h = React.createElement;
  const { useState, useEffect, useRef, useCallback, useMemo } = React;

  // ---------- Theme ----------
  // Canvases can't use CSS variables, so THEME holds the current values of
  // the lab.css tokens: readTheme() refreshes it, and a theme switch fires
  // THEME_EVENT so every useCanvas redraws. Defaults are the blue-and-white theme.
  const THEME = {
    plotBg: "#ffffff", stage: "#f3f7fe", grid: "#e3ebf8", axis: "#8ba0c8", tick: "#4c5e86", ink: "#0b1f4d",
    series: "#1f5bea", data: "#0b1f4d", ref: "#5b6d94", ref2: "#0b84c6", cursor: "#075a9c", accent: "#1a52dc",
    wall: "#33497a", key: "#1f5bea", bar: "#b4cbf6", deep: "#0b1f4d", deepInk: "#ffffff",
    font: "10px ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"
  };
  const THEME_TOKENS = {
    plotBg: "--plot", stage: "--stage", grid: "--grid", axis: "--axis", tick: "--tick", ink: "--ink",
    series: "--series", data: "--data", ref: "--ref", ref2: "--ref2", cursor: "--accent-2", accent: "--accent",
    wall: "--wall", key: "--key", bar: "--bar", deep: "--deep", deepInk: "--deep-ink"
  };
  const THEME_EVENT = "eulerlab-theme";
  const THEME_KEY = "eulerlab-theme";
  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    for (const k in THEME_TOKENS) { const v = cs.getPropertyValue(THEME_TOKENS[k]).trim(); if (v) THEME[k] = v; }
    const meta = document.querySelector('meta[name="theme-color"]');   // phone browser bar matches the page
    if (meta) meta.setAttribute("content", cs.getPropertyValue("--bg").trim());
  }
  // "light" (blue and white, the default) or "dark" (navy, when chosen in Settings).
  function currentTheme() { return document.documentElement.dataset.theme === "dark" ? "dark" : "light"; }
  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* private mode: the choice just isn't remembered */ }
    readTheme();
    window.dispatchEvent(new Event(THEME_EVENT));
  }
  readTheme();
  // Re-render on theme switches (components that draw with THEME).
  function useThemeVersion() {
    const [v, setV] = useState(0);
    useEffect(() => {
      const f = () => setV(n => n + 1);
      window.addEventListener(THEME_EVENT, f);
      return () => window.removeEventListener(THEME_EVENT, f);
    }, []);
    return v;
  }

  // ---------- Number formatting ----------
  function fmt(v, digits) {
    if (!Number.isFinite(v)) return "–";
    const a = Math.abs(v);
    if (a === 0) return "0";
    if (a < 1e-3 || a >= 1e4) return v.toExponential(digits == null ? 2 : digits);
    return v.toFixed(digits == null ? (a < 1 ? 4 : a < 100 ? 3 : 1) : digits);
  }

  // "Nice" tick positions covering [lo, hi] (Heckbert's 1-2-5 rule).
  function niceTicks(lo, hi, count) {
    const span = hi - lo;
    if (!(span > 0)) return [lo];
    const raw = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const r = raw / mag;
    const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
      out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return out;
  }

  // ---------- White → blue → navy colormap (lightness falls steadily) as a 256-entry LUT ----------
  const STOPS = [[238, 245, 255], [143, 187, 250], [31, 91, 234], [8, 22, 64]];
  const CMAP = new Uint8ClampedArray(256 * 3);
  for (let k = 0; k < 256; k++) {
    const seg = (k / 255) * 3, i = Math.min(2, Math.floor(seg)), f = seg - i;
    const a = STOPS[i], b = STOPS[i + 1];
    CMAP[3 * k]     = a[0] + (b[0] - a[0]) * f;
    CMAP[3 * k + 1] = a[1] + (b[1] - a[1]) * f;
    CMAP[3 * k + 2] = a[2] + (b[2] - a[2]) * f;
  }
  function colormap(norm) {
    const k = 3 * Math.max(0, Math.min(255, Math.round(norm * 255)));
    return "rgb(" + CMAP[k] + "," + CMAP[k + 1] + "," + CMAP[k + 2] + ")";
  }

  // ============================================================
  // Player — compute + playback engine
  // ------------------------------------------------------------
  // cfg = {
  //   init()               -> sim state at t = 0
  //   advance(sim, tTarget)-> sim state advanced towards tTarget
  //   stableDt(sim)        -> the solver's CFL time step at this state
  //   record(sim)          -> compact snapshot (copied arrays)
  //   check(sim)           -> null, or an error string (NaN, negative p, ...)
  //   tEnd, maxFrames, playSeconds (wall time of a full run at 1x)
  //   onChange()           -> called once per animation frame while active
  // }
  // A frame is recorded each time the solution passes the next multiple of
  // tEnd / maxFrames. Steps are never clipped to land on a frame time (that
  // would add a sliver step per frame); frames keep their actual t and are
  // looked up by binary search.
  // ============================================================
  const SLICE_MS_PLAYING = 8;    // compute budget per animation frame while playing
  const SLICE_MS_SOLVING = 10;   // ... while solving flat out (leaves room to paint at 60 fps)
  const CHUNK_MS = 4;            // target wall time of one advance() call
  const CHUNK_SLACK = 0.02;      // aim a chunk 2% of a step short of k whole steps,
                                 // so its last step is trimmed, not followed by a sliver

  function Player(cfg) {
    this.cfg = cfg;
    this.tEnd = cfg.tEnd;
    this.maxFrames = Math.max(2, cfg.maxFrames | 0);
    this.dtFrame = cfg.tEnd / this.maxFrames;
    this.playSeconds = cfg.playSeconds || 8;
    this.speed = 1;
    this.frames = [];
    this.sim = null;
    this.cursorT = 0;
    this.playing = false;
    this.follow = false;      // cursor tracks the compute frontier (solve mode)
    this.done = false;
    this.error = null;
    this.computeMs = 0;
    this._stepsPerChunk = 1;
    this._nextFrameT = 0;
    this._raf = null;
    this._last = 0;
    this._dead = false;
    this._loop = this._loop.bind(this);
  }

  Player.prototype.start = function (mode) {
    this.frames = []; this.done = false; this.error = null; this.computeMs = 0;
    this._stepsPerChunk = 1; this._nextFrameT = this.dtFrame;
    try {
      this.sim = this.cfg.init();
      this.frames.push({ t: this.sim.t, step: this.sim.step, snap: this.cfg.record(this.sim) });
    } catch (e) {
      this.error = "Initialisation failed: " + e.message;
    }
    this.cursorT = 0;
    this.playing = mode === "play";
    this.follow = mode !== "play";
    this._kick();
  };

  Player.prototype.frontierT = function () {
    return this.frames.length ? this.frames[this.frames.length - 1].t : 0;
  };
  // Index of the recorded frame nearest to time t.
  Player.prototype.indexAt = function (t) {
    const F = this.frames;
    let lo = 0, hi = F.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (F[mid].t <= t) lo = mid; else hi = mid - 1; }
    return lo + 1 < F.length && F[lo + 1].t - t < t - F[lo].t ? lo + 1 : lo;
  };
  Player.prototype.frameAt = function (t) {
    return this.frames.length ? this.frames[this.indexAt(t)] : null;
  };
  Player.prototype.current = function () { return this.frameAt(this.cursorT); };
  Player.prototype.progress = function () { return this.frontierT() / this.tEnd; };

  Player.prototype.play = function () {
    if (this.error && !this.frames.length) return;
    if (this.cursorT >= this.tEnd - 0.5 * this.dtFrame) this.cursorT = 0;   // replay from the top
    this.playing = true; this.follow = false; this._kick();
  };
  Player.prototype.pause = function () { this.playing = false; this.follow = false; this._notify(); };
  Player.prototype.toggle = function () { this.playing ? this.pause() : this.play(); };
  Player.prototype.seek = function (t) {
    this.cursorT = Math.max(0, Math.min(this.frontierT(), t));
    this.follow = false; this._notify();
  };
  Player.prototype.stepFrame = function (dir) {
    if (!this.frames.length) return;
    this.playing = false;
    const k = Math.max(0, Math.min(this.frames.length - 1, this.indexAt(this.cursorT) + dir));
    this.seek(this.frames[k].t);
  };
  Player.prototype.setSpeed = function (s) { this.speed = s; this._notify(); };
  Player.prototype.destroy = function () {
    this._dead = true;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  };
  Player.prototype.status = function () {
    if (this.error) return "error";
    if (this.playing && !this.done && this.cursorT >= this.frontierT() - 1e-12) return "buffering";
    if (this.playing) return "playing";
    if (!this.done) return "computing";
    return "ready";
  };

  Player.prototype._notify = function () { if (!this._dead && this.cfg.onChange) this.cfg.onChange(); };
  Player.prototype._kick = function () {
    if (this._dead) return;
    if (!this._raf) { this._last = performance.now(); this._raf = requestAnimationFrame(this._loop); }
    this._notify();
  };

  // Advance the simulation by roughly CHUNK_MS of work: k whole CFL steps,
  // with k re-tuned from the measured cost per step.
  Player.prototype._computeChunk = function () {
    const cfg = this.cfg, sim = this.sim;
    const dt = cfg.stableDt(sim);
    if (!(dt > 0 && dt < Infinity)) {
      this.error = "The solver stalled (non-finite time step) at t = " + fmt(sim.t) + ".";
      return;
    }
    const target = Math.min(this.tEnd, sim.t + (this._stepsPerChunk - CHUNK_SLACK) * dt);
    const s0 = sim.step, w0 = performance.now();
    const next = cfg.advance(sim, target);
    const wall = performance.now() - w0;
    this.computeMs += wall;
    const steps = next.step - s0;
    if (!Number.isFinite(next.t) || steps === 0) {
      this.error = "The solver stalled at t = " + fmt(sim.t) + ".";
      return;
    }
    this.sim = next;
    const bad = cfg.check ? cfg.check(next) : null;
    if (bad) { this.error = bad + " at t = " + fmt(next.t) + "."; return; }
    this._stepsPerChunk = Math.max(1, Math.floor(CHUNK_MS * steps / Math.max(wall, 1e-3)));

    const finished = next.t >= this.tEnd * (1 - 1e-12);
    if (finished || next.t >= this._nextFrameT) {
      this.frames.push({ t: next.t, step: next.step, snap: cfg.record(next) });
      this._nextFrameT = (Math.floor(next.t / this.dtFrame + 1e-9) + 1) * this.dtFrame;
      if (finished) this.done = true;
    }
  };

  Player.prototype._loop = function (now) {
    this._raf = null;
    if (this._dead) return;
    const dtWall = Math.min(0.1, (now - this._last) / 1000);   // clamp after tab switches
    this._last = now;

    if (!this.done && !this.error) {
      const budget = this.playing ? SLICE_MS_PLAYING : SLICE_MS_SOLVING;
      const w0 = performance.now();
      try {
        while (!this.done && !this.error && performance.now() - w0 < budget) this._computeChunk();
      } catch (e) {
        this.error = "Solver error: " + e.message;
      }
    }

    if (this.playing) {
      this.cursorT += dtWall * this.speed * this.tEnd / this.playSeconds;
      const front = this.frontierT();
      if (this.cursorT >= front) {
        this.cursorT = front;
        if (this.done || this.error) this.playing = false;
      }
    } else if (this.follow) {
      this.cursorT = this.frontierT();
    }

    this._notify();
    if (this.playing || (!this.done && !this.error)) this._raf = requestAnimationFrame(this._loop);
  };

  // React binding: returns [player, start(cfg, mode)]. Each Player update
  // bumps one counter, so the page re-renders once per animation frame.
  function usePlayer() {
    const [, setTick] = useState(0);
    const ref = useRef(null);
    const start = useCallback((cfg, mode) => {
      if (ref.current) ref.current.destroy();
      const p = new Player(Object.assign({}, cfg, { onChange: () => setTick(n => n + 1) }));
      ref.current = p;
      p.start(mode);
      return p;
    }, []);
    useEffect(() => () => { if (ref.current) ref.current.destroy(); }, []);
    return [ref.current, start];
  }

  // ============================================================
  // Canvas helpers
  // ============================================================

  // Size a canvas's backing store to its CSS box × devicePixelRatio.
  function fitCanvas(cv) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, hh = cv.clientHeight;
    const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(hh * dpr));
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W: w, H: hh };
  }

  // Calls draw(ctx, W, H) after every render and whenever the canvas resizes.
  function useCanvas(draw, deps) {
    const ref = useRef(null);
    const drawRef = useRef(draw);
    drawRef.current = draw;
    const themeV = useThemeVersion();
    useEffect(() => {
      const cv = ref.current; if (!cv) return;
      const f = fitCanvas(cv); drawRef.current(f.ctx, f.W, f.H);
    }, (deps || []).concat([themeV]));
    useEffect(() => {
      const cv = ref.current; if (!cv || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => { const f = fitCanvas(cv); drawRef.current(f.ctx, f.W, f.H); });
      ro.observe(cv);
      return () => ro.disconnect();
    }, []);
    return ref;
  }

  // Axis range with hysteresis: expands immediately so data never clips, and
  // relaxes inward a little each frame so autoscaling doesn't jitter.
  const SHRINK_RATE = 0.12;
  function useSmoothRange(lo, hi, resetKey) {
    const st = useRef({ key: null, lo: 0, hi: 1 });
    const s = st.current;
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [s.lo, s.hi];
    if (s.key !== resetKey) { s.key = resetKey; s.lo = lo; s.hi = hi; return [lo, hi]; }
    s.lo = lo < s.lo ? lo : s.lo + (lo - s.lo) * SHRINK_RATE;
    s.hi = hi > s.hi ? hi : s.hi + (hi - s.hi) * SHRINK_RATE;
    return [s.lo, s.hi];
  }

  function finiteRange(arrs) {
    let lo = Infinity, hi = -Infinity;
    for (const a of arrs) {
      if (!a) continue;
      for (let i = 0; i < a.length; i++) {
        const v = a[i];
        if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
      }
    }
    return [lo, hi];
  }

  // ---------- Line plot ----------
  const MIN_REL_SPAN = 0.02;
  // o = { x, y, ref, lo, hi, logY, hoverX, xLabel }
  function drawPlot(ctx, W, H, o) {
    const pad = { l: 46, r: 10, t: 8, b: 22 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    ctx.clearRect(0, 0, W, H);                          // the card shows through
    if (!o.x || o.x.length < 2 || pw <= 0 || ph <= 0) return null;

    const tr = o.logY ? (v => Math.log10(Math.max(v, 1e-300))) : (v => v);
    const pts = o.points || null;
    let lo = tr(o.lo), hi = tr(o.hi);
    if (!(hi > lo)) { const c = Number.isFinite(lo) ? lo : 0; lo = c - 0.5; hi = c + 0.5; }
    // A nearly constant series (e.g. steady mass flow) spans at least
    // MIN_REL_SPAN of its magnitude, so round-off isn't blown up into noise.
    if (!o.logY) {
      const minSpan = MIN_REL_SPAN * Math.max(Math.abs(lo), Math.abs(hi));
      if (hi - lo < minSpan) { const c = 0.5 * (lo + hi); lo = c - 0.5 * minSpan; hi = c + 0.5 * minSpan; }
    }
    const yPad = (hi - lo) * 0.06; lo -= yPad; hi += yPad;
    const xMin = o.x[0], xMax = o.x[o.x.length - 1];
    const X = v => pad.l + ((v - xMin) / (xMax - xMin)) * pw;
    const Y = v => pad.t + (1 - (tr(v) - lo) / (hi - lo)) * ph;

    // grid + ticks
    ctx.font = THEME.font; ctx.lineWidth = 1;
    ctx.strokeStyle = THEME.grid; ctx.fillStyle = THEME.tick;
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    const yt = o.logY
      ? niceTicks(Math.ceil(lo), Math.floor(hi), 4).filter(v => v === Math.round(v))
      : niceTicks(lo, hi, 4);
    for (const v of yt) {
      const py = Math.round(pad.t + (1 - (v - lo) / (hi - lo)) * ph) + 0.5;
      ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(pad.l + pw, py); ctx.stroke();
      ctx.fillText(o.logY ? "1e" + v : fmt(v, Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? 0 : undefined)
                   .replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), pad.l - 6, py);
    }
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (const v of niceTicks(xMin, xMax, 5)) ctx.fillText(String(+v.toFixed(6)), Math.round(X(v)) + 0.5, pad.t + ph + 6);
    ctx.strokeStyle = THEME.axis;                       // baseline only: horizontal grid, no box
    ctx.beginPath(); ctx.moveTo(pad.l, pad.t + ph + 0.5); ctx.lineTo(pad.l + pw, pad.t + ph + 0.5); ctx.stroke();

    ctx.save();
    ctx.beginPath(); ctx.rect(pad.l, pad.t, pw, ph); ctx.clip();
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const line = (arr, color, width, dash) => {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash || []);
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < o.x.length; i++) {
        const v = arr[i];
        if (!Number.isFinite(v)) { pen = false; continue; }
        const px = X(o.x[i]), py = Y(v);
        if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
      }
      ctx.stroke(); ctx.setLineDash([]);
    };
    if (o.ref) line(o.ref, THEME.ref, 1.25, [4, 3]);
    if (o.ref2) line(o.ref2, THEME.ref2, 1.5, [8, 3]);
    line(o.y, THEME.series, 2);
    if (pts) {                                   // measured data: hollow 8 px markers with a surface ring
      for (const q of pts) {
        if (!Number.isFinite(q.y) || q.x < xMin || q.x > xMax) continue;
        const px = X(q.x), py = Y(q.y);
        ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.lineWidth = 4; ctx.strokeStyle = THEME.plotBg; ctx.stroke();
        ctx.lineWidth = 1.75; ctx.strokeStyle = THEME.data; ctx.stroke();
      }
    }

    // linked hover cursor
    let hit = null;
    if (o.hoverX != null && o.hoverX >= xMin && o.hoverX <= xMax) {
      const i = Math.max(0, Math.min(o.x.length - 1,
                Math.round(((o.hoverX - xMin) / (xMax - xMin)) * (o.x.length - 1))));
      const px = Math.round(X(o.x[i])) + 0.5;
      ctx.strokeStyle = THEME.cursor; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();
      if (Number.isFinite(o.y[i])) {
        ctx.fillStyle = THEME.series; ctx.strokeStyle = THEME.plotBg; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px, Y(o.y[i]), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      hit = i;
    }
    ctx.restore();
    return { pad, pw, xMin, xMax, hit };
  }

  // ============================================================
  // Components
  // ============================================================

  // Dialogs: focus moves in when one opens, Tab stays inside, Escape closes it,
  // and focus returns to the control that opened it.
  const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)";
  function useDialogFocus(open, onClose) {
    const ref = useRef(null), close = useRef(onClose); close.current = onClose;
    useEffect(() => {
      if (!open || !ref.current) return undefined;
      const box = ref.current, opener = document.activeElement;
      const items = () => Array.from(box.querySelectorAll(FOCUSABLE)).filter(el => el.tabIndex >= 0 && el.offsetParent !== null);
      if (items()[0]) items()[0].focus();
      const onKey = e => {
        if (e.key === "Escape") return close.current();
        if (e.key !== "Tab") return;
        const list = items(), first = list[0], last = list[list.length - 1];
        const at = document.activeElement, outside = !box.contains(at);
        if (e.shiftKey ? at === first || outside : at === last || outside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      };
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("keydown", onKey);
        if (opener && opener.isConnected && opener.focus) opener.focus();
      };
    }, [open]);
    return ref;
  }

  // Keeps a dialog on screen while its closing animation runs (lab.css, .closing).
  const EXIT_MS = 160;
  function useExit(open) {
    const [linger, setLinger] = useState(open);
    useEffect(() => {
      if (open) { setLinger(true); return undefined; }
      const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      const t = setTimeout(() => setLinger(false), still ? 0 : EXIT_MS);
      return () => clearTimeout(t);
    }, [open]);
    return { shown: open || linger, closing: open ? "" : " closing" };
  }

  // Keyboard probing for a field view over 0…L: spread onto its canvas. It acts as a
  // slider, so the arrow keys move the probe that every linked plot shows.
  const PROBE_STEPS = 100;
  function probeSlider({ hoverX, L, onHover, label, valueText }) {
    const at = hoverX == null ? 0.5 * L : hoverX, d = L / PROBE_STEPS;
    const moves = { ArrowLeft: at - d, ArrowDown: at - d, ArrowRight: at + d, ArrowUp: at + d,
                    PageDown: at - 10 * d, PageUp: at + 10 * d, Home: 0, End: L };
    return {
      role: "slider", tabIndex: 0, "aria-label": label, "aria-valuemin": 0, "aria-valuemax": L, "aria-valuenow": +at.toPrecision(4),
      "aria-valuetext": hoverX == null ? "no probe; use the arrow keys" : valueText,
      onKeyDown: e => {
        if (e.key === "Escape") return onHover(null);
        if (!(e.key in moves)) return;
        e.preventDefault(); e.stopPropagation();           // not the "step one frame" shortcut
        onHover(Math.max(0, Math.min(L, moves[e.key])));
      }
    };
  }
  // The field's value at x, for the probe's spoken text.
  function probeText(x, L, field, name) {
    if (x == null || !field) return "";
    const i = Math.max(0, Math.min(field.length - 1, Math.floor(x / L * field.length)));
    return "x = " + fmt(x, 3) + ", " + name + " " + fmt(field[i], 3);
  }

  // Number input that keeps the user's text while typing ("0.", "-", "1e")
  // and only reports finite numbers upward.
  function NumField({ label, value, onChange, step, title }) {
    const [text, setText] = useState(String(value));
    const last = useRef(value);
    if (value !== last.current) { last.current = value; if (parseFloat(text) !== value) setText(String(value)); }
    return h("label", { className: "field", title },
      h("span", { className: "field-label" }, label),
      h("input", {
        type: "number", value: text, step: step || 0.1,
        onChange: e => {
          setText(e.target.value);
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) { last.current = v; onChange(v); }
        }
      }));
  }

  function SelectField({ label, value, onChange, options }) {
    return h("label", { className: "field" },
      h("span", { className: "field-label" }, label),
      h("select", { value, onChange: e => onChange(e.target.value) },
        options.map(o => {
          const v = typeof o === "string" ? o : o.value;
          return h("option", { key: v, value: v }, typeof o === "string" ? o : o.label);
        })));
  }

  function Section({ title, children, open, aside }) {
    return h("details", { className: "rail-section", open: open !== false },
      h("summary", null, h("span", null, title), aside ? h("span", { className: "aside" }, aside) : null),
      h("div", { className: "rail-body" }, children));
  }

  function Segmented({ value, onChange, options, label }) {
    return h("div", { className: "segmented", role: "radiogroup", "aria-label": label },
      options.map((o, i) => {
        const v = typeof o === "string" ? o : o.value;
        // One Tab stop per group; the arrow keys move the choice, as with native radios.
        const onKeyDown = e => {
          const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
          if (!step) return;
          e.preventDefault(); e.stopPropagation();
          const k = (i + step + options.length) % options.length, next = options[k];
          e.currentTarget.parentNode.children[k].focus();
          onChange(typeof next === "string" ? next : next.value);
        };
        return h("button", {
          key: v, type: "button", role: "radio", "aria-checked": v === value, tabIndex: v === value ? 0 : -1, onKeyDown,
          className: v === value ? "on" : "", onClick: () => onChange(v)
        }, typeof o === "string" ? o : o.label);
      }));
  }

  function Toggle({ checked, onChange, label }) {
    return h("label", { className: "toggle" },
      h("input", { type: "checkbox", checked, onChange: e => onChange(e.target.checked) }),
      h("span", null, label));
  }

  // Canvas line plot with a linked hover cursor and a live readout.
  // Hovering reports a domain x through onHover so every plot (and the
  // field view) can show the same probe position.
  // yScale converts SI values for display (e.g. 1e-3 for Pa → kPa); points are
  // measured data [{x, y}] in display units, drawn as hollow markers.
  function PlotCard({ title, x, y: yRaw, refY: refRaw, hoverX, onHover, resetKey, logY, refLabel, wide,
                      yScale, points, pointsLabel, ref2: ref2Raw, ref2Label }) {
    const sc = yScale || 1;
    const y = useMemo(() => (sc === 1 || !yRaw ? yRaw : Array.from(yRaw, v => v * sc)), [yRaw, sc]);
    const refArr = useMemo(() => (sc === 1 || !refRaw ? refRaw : Array.from(refRaw, v => v * sc)), [refRaw, sc]);
    const ref2 = useMemo(() => (sc === 1 || !ref2Raw ? ref2Raw : Array.from(ref2Raw, v => v * sc)), [ref2Raw, sc]);
    const ptsY = points ? points.map(q => q.y) : null;
    const [rlo, rhi] = finiteRange(logY ? [y] : [y, refArr, ref2, ptsY]);
    const [lo, hi] = useSmoothRange(rlo, rhi, resetKey);
    const geo = useRef(null);
    const cvRef = useCanvas((ctx, W, H) => {
      geo.current = drawPlot(ctx, W, H, { x, y, ref: refArr, ref2, lo, hi, logY, hoverX, points });
    }, [x, y, refArr, ref2, lo, hi, logY, hoverX, points]);

    const onMove = e => {
      const g = geo.current; if (!g || !onHover) return;
      const r = e.currentTarget.getBoundingClientRect();
      const f = (e.clientX - r.left - g.pad.l) / g.pw;
      onHover(f < 0 || f > 1 ? null : g.xMin + f * (g.xMax - g.xMin));
    };
    let readout = null;
    if (hoverX != null && x && x.length) {
      const i = Math.max(0, Math.min(x.length - 1,
                Math.round(((hoverX - x[0]) / (x[x.length - 1] - x[0])) * (x.length - 1))));
      readout = h("span", { className: "readout" },
        h("b", null, fmt(y[i])),
        refArr && Number.isFinite(refArr[i]) ? h("span", { className: "muted" }, " · ref " + fmt(refArr[i])) : null,
        ref2 && Number.isFinite(ref2[i]) ? h("span", { className: "muted" }, " · " + (ref2Label || "ref 2") + " " + fmt(ref2[i])) : null);
    }
    const label = "Plot of " + title + (x && x.length && Number.isFinite(rlo) && Number.isFinite(rhi)
      ? ". Horizontal axis from " + fmt(x[0], 3) + " to " + fmt(x[x.length - 1], 3) + "; values from " + fmt(rlo, 3) + " to " + fmt(rhi, 3)
        + (refArr ? ", with the " + (refLabel || "exact") + " solution dashed" : "") + "."
      : ".");
    return h("figure", { className: "plot-card" + (wide ? " wide" : "") },
      h("figcaption", null,
        h("span", { className: "plot-title" }, title),
        readout,
        refArr || ref2 || points ? h("span", { className: "legend" },
          h("i", { className: "sw-num" }), "numerical",
          refArr ? h("i", { className: "sw-ref" }) : null, refArr ? (refLabel || "exact") : null,
          ref2 ? h("i", { className: "sw-ref2" }) : null, ref2 ? (ref2Label || "ref 2") : null,
          points ? h("i", { className: "sw-data" }) : null, points ? (pointsLabel || "data") : null) : null),
      h("canvas", { ref: cvRef, className: "plot-canvas", role: "img", "aria-label": label, onPointerMove: onMove, onPointerDown: onMove,
                    onPointerLeave: e => onHover && e.pointerType !== "touch" && onHover(null) }));
  }

  // ---------- Summary cards ----------
  // tone: "key" (filled blue) or "deep" (navy); rows: [[label, value]]; progress 0…1 draws the run as blocks.
  const PROGRESS_BLOCKS = 10;
  function SummaryCard({ tone, title, big, unit, sub, rows, progress }) {
    return h("section", { className: "sum " + tone },
      h("h2", null, title),
      h("p", { className: "big" }, big, unit ? h("small", null, " " + unit) : null),
      sub ? h("div", { className: "sub" }, sub) : null,
      rows ? h("dl", null, rows.map(([k, v]) => h("div", { key: k }, h("dt", null, k), h("dd", null, v)))) : null,
      progress != null ? h("div", { className: "blocks", "aria-hidden": true },
        Array.from({ length: PROGRESS_BLOCKS }, (_, i) => h("i", { key: i, className: i < Math.round(progress * PROGRESS_BLOCKS) ? "on" : "" }))) : null);
  }

  // Mean of a field over n equal stretches of the domain.
  function binMeans(field, n) {
    if (!field) return null;
    const N = field.length, out = [];
    for (let k = 0; k < n; k++) {
      const a = Math.floor(k * N / n), b = Math.max(a + 1, Math.floor((k + 1) * N / n));
      let sum = 0;
      for (let i = a; i < b; i++) sum += field[i];
      out.push(sum / (b - a));
    }
    return out;
  }

  // Rounded columns from zero, the largest one (or the one under the pointer) filled and labelled.
  // values, labels: same length; line: optional values drawn as a line over the columns.
  const short = v => { const a = Math.abs(v); return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(2) : String(+v.toPrecision(4)); };
  function ColumnChart({ title, note, values, labels, line, unit, axis }) {
    const [over, setOver] = useState(null);
    const geo = useRef(null);
    const ref = useCanvas((ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const all = values.concat(line || []).filter(Number.isFinite);
      if (!all.length) return;
      const top = 34, bottom = 20, ph = H - top - bottom, n = values.length, slot = W / n, w = Math.min(38, slot * 0.66), r = Math.min(13, w / 2);
      const hi = Math.max(0, ...all), lo = Math.min(0, ...all), span = hi - lo || 1;
      const X = i => (i + 0.5) * slot, Y = v => top + (hi - v) / span * ph;
      geo.current = { slot, n };
      let peak = 0;
      values.forEach((v, i) => { if (v > values[peak]) peak = i; });
      const at = over != null && over < n ? over : peak;
      ctx.strokeStyle = THEME.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, Math.round(Y(0)) + 0.5); ctx.lineTo(W, Math.round(Y(0)) + 0.5); ctx.stroke();
      values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const y0 = Math.min(Y(0), Y(v)), hh = Math.max(2, Math.abs(Y(v) - Y(0)));
        ctx.fillStyle = i === at ? THEME.key : THEME.bar;
        ctx.beginPath(); ctx.roundRect(X(i) - w / 2, y0, w, hh, Math.min(r, hh / 2)); ctx.fill();
      });
      if (line) {
        ctx.strokeStyle = THEME.ref; ctx.lineWidth = 1.5; ctx.lineJoin = "round"; ctx.setLineDash([4, 3]); ctx.beginPath();
        line.forEach((v, i) => ctx.lineTo(X(i), Y(v)));
        ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.font = THEME.font; ctx.fillStyle = THEME.tick; ctx.textBaseline = "bottom";
      labels.forEach((t, i) => {
        if (!t) return;
        ctx.textAlign = n > 8 && i === 0 ? "left" : n > 8 && i === n - 1 ? "right" : "center";
        ctx.fillText(t, ctx.textAlign === "left" ? 2 : ctx.textAlign === "right" ? W - 2 : X(i), H - 2);
      });
      // callout above the filled column
      const text = (Number.isFinite(values[at]) ? short(values[at]) : "–") + (unit ? " " + unit : "");
      ctx.font = "600 12px " + getComputedStyle(ctx.canvas).fontFamily;
      const tw = ctx.measureText(text).width + 18, tx = Math.max(0, Math.min(W - tw, X(at) - tw / 2));
      const ty = Math.max(0, Math.min(Y(values[at]), line ? Y(line[at]) : Infinity, Y(0)) - 30);
      ctx.fillStyle = THEME.deep; ctx.beginPath(); ctx.roundRect(tx, ty, tw, 24, 9); ctx.fill();
      ctx.fillStyle = THEME.deepInk; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, tx + tw / 2, ty + 12.5);
    }, [values, labels, line, unit, over]);
    const move = e => {
      const g = geo.current; if (!g) return;
      setOver(Math.max(0, Math.min(g.n - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / g.slot))));
    };
    return h("section", { className: "sum wide" },
      h("div", { className: "sum-head" }, h("h2", null, title), note ? h("span", { className: "muted" }, note) : null),
      h("canvas", { ref, className: "columns-canvas", role: "img", onPointerMove: move, onPointerDown: move, onPointerLeave: () => setOver(null),
                    "aria-label": title + ", column chart" + (axis ? " " + axis : "") + ": " + values.map((v, i) => (labels[i] && values.length <= 8 ? labels[i] + " " : "") + short(v)).join(", ") + (unit ? " " + unit : "") + "." }));
  }

  // ---------- Transport bar: solve / play / scrub / speed ----------
  const SPEEDS = [0.25, 0.5, 1, 2, 4];
  const STATUS_TEXT = {
    idle: "idle", computing: "computing", playing: "playing",
    buffering: "buffering", ready: "ready", error: "error", stale: "params changed"
  };
  // tUnit = { scale, label } shows time in display units (e.g. ms for SI runs).
  function Transport({ player, stale, onSolve, onPlay, info, tUnit }) {
    const ts = tUnit ? tUnit.scale : 1, tl = tUnit ? " " + tUnit.label : "";
    const p = player;
    const status = stale ? "stale" : (p ? p.status() : "idle");
    const tEnd = p ? p.tEnd : 1;
    const cursor = p ? p.cursorT : 0;
    const buffered = p ? p.progress() : 0;
    const playing = p && p.playing;
    return h("div", { className: "transport" },
      h("button", { className: "btn btn-primary", onClick: onSolve, title: "Solve to t_end (Enter)", "aria-busy": status === "computing" || status === "buffering" }, "Solve"),
      h("button", {
        className: "btn icon", onClick: () => (p && !stale ? p.toggle() : onPlay()),
        title: playing ? "Pause (Space)" : "Play (Space)", "aria-label": playing ? "Pause" : "Play"
      },
        // Drawn, not typed: phones show the ▶ character as an emoji.
        h("svg", { viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": true }, h("path", { d: playing ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M7 4.5v15l12-7.5z" }))),
      h("button", { className: "btn icon", disabled: !p, onClick: () => p && p.stepFrame(-1),
                    title: "Previous frame (←)", "aria-label": "Previous frame" }, "‹"),
      h("button", { className: "btn icon", disabled: !p, onClick: () => p && p.stepFrame(1),
                    title: "Next frame (→)", "aria-label": "Next frame" }, "›"),
      h("div", { className: "scrub" },
        h("div", { className: "scrub-buffer", style: { width: (100 * buffered).toFixed(2) + "%" } }),
        h("input", {
          type: "range", min: 0, max: 1000, step: 1, "aria-label": "Time",
          value: Math.round(1000 * cursor / tEnd),
          disabled: !p,
          onChange: e => p && (p.pause(), p.seek(tEnd * e.target.value / 1000))
        })),
      h("select", { className: "speed", value: p ? p.speed : 1, title: "Playback speed", "aria-label": "Playback speed",
                    onChange: e => p && p.setSpeed(parseFloat(e.target.value)) },
        SPEEDS.map(s => h("option", { key: s, value: s }, s + "×"))),
      h("div", { className: "clock" },
        h("span", null, h("span", { className: "muted" }, "t "), fmt(cursor * ts, 4)),
        h("span", { className: "muted" }, " / " + fmt(tEnd * ts, 3) + tl)),
      info ? h("div", { className: "meta" }, info) : null,
      h("span", { className: "chip chip-" + status, role: "status" }, STATUS_TEXT[status] || status));
  }

  // ---------- Sidebar: workspaces, other pages, tools (a top bar on phones) ----------
  const LAB_TABS = [
    { id: "shocktube", label: "Shock tube", href: "lab.html#shocktube", icon: "M3 8h18v8H3zM11 8v8M15.5 10.5v3" },
    { id: "nozzle",    label: "Nozzle",     href: "lab.html#nozzle",    icon: "M3 5c5 0 5 4.5 8 4.5S16 6 21 5M3 19c5 0 5-4.5 8-4.5s5 3.5 10 4.5" },
    { id: "facility",  label: "Facility",   href: "lab.html#facility",  icon: "M4 20h16M9 20 20 9M9 20l6-15M9 20 6 5" },
    { id: "verify",    label: "Verify",     href: "lab.html#verify",    icon: "M4 4v16h16M8 15l4-4 2.5 2.5L20 7" },
    { id: "2d",        label: "2D field",   href: "index2d.html",       icon: "M4 4h16v16H4zM4 12h16M12 4v16" }
  ];
  const MORE_LINKS = [
    { label: "Learn",       href: "learn/index.html",       icon: "M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13" },
    { label: "Calculators", href: "calculators/index.html", icon: "M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01" },
    { label: "Validation",  href: "validation.html",        icon: "M5 12.5 10 17.5 19.5 7" }
  ];
  const SEARCH_PATH = "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20.5 20.5";
  const HELP_PATH = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.8h.01";
  const icon = d => h("svg", { viewBox: "0 0 24 24", "aria-hidden": true }, h("path", { d }));
  const THEME_OPTIONS = [{ value: "light", label: "Blue and white" }, { value: "dark", label: "Navy" }];
  const GEAR_PATH = "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" +
    "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";

  // Settings drawer: appearance. Opened from the gear in the sidebar.
  function SettingsDrawer({ open, onClose }) {
    const [pref, setPref] = useState(currentTheme);
    useEffect(() => {
      const f = () => setPref(currentTheme());
      window.addEventListener(THEME_EVENT, f);
      return () => window.removeEventListener(THEME_EVENT, f);
    }, []);
    const boxRef = useDialogFocus(open, onClose), { shown, closing } = useExit(open);
    if (!shown) return null;
    return h("div", { className: "drawer-backdrop" + closing, onClick: onClose },
      h("aside", { ref: boxRef, className: "drawer", onClick: e => e.stopPropagation(), role: "dialog", "aria-modal": open, "aria-label": "Settings" },
        h("button", { className: "btn icon drawer-close", onClick: onClose, "aria-label": "Close" }, "×"),
        h("h2", null, "Settings"),
        h("h3", null, "Appearance"),
        h("div", { className: "setting" },
          h("div", null,
            h("div", { className: "setting-title" }, "Theme"),
            h("p", { className: "setting-note" },
              "Applies to every page and is remembered on this device.")),
          h(Segmented, { label: "Theme", value: pref, options: THEME_OPTIONS, onChange: setTheme }))));
  }

  // Phones: the control rail is a bottom sheet (lab.css, body.rail-open), so the
  // results come first. This floating button opens it; choosing a preset closes it.
  function RailSheetToggle() {
    const [open, setOpen] = useState(false);
    useEffect(() => {
      document.body.classList.toggle("rail-open", open);
      if (!open) return;
      const onClick = e => { if (e.target.closest && e.target.closest(".rail .preset")) setOpen(false); };
      const onKey = e => { if (e.key === "Escape") setOpen(false); };
      document.addEventListener("click", onClick);
      window.addEventListener("keydown", onKey);
      return () => { document.removeEventListener("click", onClick); window.removeEventListener("keydown", onKey); };
    }, [open]);
    return h(React.Fragment, null,
      open ? h("div", { className: "rail-scrim", onClick: () => setOpen(false), "aria-hidden": true }) : null,
      h("button", { className: "rail-fab" + (open ? " on" : ""), type: "button", "aria-expanded": open,
                    onClick: () => setOpen(!open) },
        open ? "Show results" : "Parameters"));
  }

  function TopBar({ active, onHelp, onAsk }) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    // The lab's #hash picks the workspace, so the skip link moves focus itself.
    const skip = e => { e.preventDefault(); const m = document.getElementById("main"); if (m) m.focus(); };
    const link = (t, on) => h("a", { key: t.href, href: t.href, title: t.label, className: "tab" + (on ? " on" : ""), "aria-current": on ? "page" : undefined }, icon(t.icon), t.label);
    // The drawers sit beside the bar, not in it: its blur would trap anything position: fixed.
    return h(React.Fragment, null,
      h("a", { className: "skip-link", href: "#main", onClick: skip }, "Skip to the results"),
      h("header", { className: "side" },
        h("a", { className: "brand", href: "index.html", title: "Back to the start page" },
          h("span", { className: "brand-mark", "aria-hidden": true }), "Euler’s Lab"),
        h("nav", { className: "tabs", "aria-label": "Workspaces" }, LAB_TABS.map(t => link(t, t.id === active))),
        h("nav", { className: "side-more", "aria-label": "Site" }, h("div", { className: "side-label", "aria-hidden": true }, "Read"), MORE_LINKS.map(t => link(t))),
        h("div", { className: "side-tools" },
          onAsk && _ai() ? h("button", { className: "btn ghost ask-ai", onClick: onAsk, title: "Ask the AI assistant about this run" }, "Ask AI") : null,
          h(AccountButton, { next: active === "2d" ? "index2d.html" : "lab.html#" + active }),
          window.EulerSearch ? h("button", { className: "tab", type: "button", "data-search": true, title: "Search (Ctrl+K)" }, icon(SEARCH_PATH), "Search") : null,
          h("button", { className: "tab", type: "button", onClick: () => setSettingsOpen(true), title: "Settings" }, icon(GEAR_PATH), "Settings"),
          h("button", { className: "tab", type: "button", onClick: onHelp, title: "Help & shortcuts (?)" }, icon(HELP_PATH), "Help"))),
      h(SettingsDrawer, { open: settingsOpen, onClose: () => setSettingsOpen(false) }),
      h(RailSheetToggle));
  }

  // The workspace's title, what is loaded in it, and the numerical scheme.
  function PageHead({ title, name, scheme }) {
    return h("div", { className: "page-head" }, h("h1", null, title),
      name ? h("span", { className: "case-name" }, name) : null,
      scheme ? h("span", { className: "scheme" }, scheme) : null);
  }

  function HelpDrawer({ open, onClose, children }) {
    const boxRef = useDialogFocus(open, onClose), { shown, closing } = useExit(open);
    if (!shown) return null;
    return h("div", { className: "drawer-backdrop" + closing, onClick: onClose },
      h("aside", { ref: boxRef, className: "drawer", onClick: e => e.stopPropagation(), role: "dialog", "aria-modal": open, "aria-label": "Help" },
        h("button", { className: "btn icon drawer-close", onClick: onClose, "aria-label": "Close" }, "×"),
        children,
        h("h3", null, "Shortcuts"),
        h("dl", { className: "keys" },
          h("dt", null, "Enter"), h("dd", null, "solve to t_end"),
          h("dt", null, "Space"), h("dd", null, "play / pause"),
          h("dt", null, "← →"),   h("dd", null, "step one frame"),
          h("dt", null, "Home End"), h("dd", null, "jump to start / end"),
          h("dt", null, "Tab, then ← →"), h("dd", null, "on the 1D field view: move the probe"),
          h("dt", null, "Ctrl K"), h("dd", null, "search presets, tutorials and calculators"),
          h("dt", null, "?"),     h("dd", null, "toggle this panel")),
        h("p", { style: { marginTop: 22 } }, "Found a wrong number, or something confusing? ", h("a", { href: "contact.html" }, "Tell us"), "."),
        h("p", null, h("a", { href: "privacy.html" }, "Privacy"), " · ", h("a", { href: "terms.html" }, "Terms"))));
  }

  // Global keyboard shortcuts (ignored while typing in a field).
  function useShortcuts(handlers) {
    const ref = useRef(handlers); ref.current = handlers;
    useEffect(() => {
      const onKey = e => {
        const tag = (e.target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "select" || tag === "textarea" || e.metaKey || e.ctrlKey || e.altKey) return;
        // Enter and Space belong to a focused button, link or section heading.
        if ((e.key === "Enter" || e.key === " ") && e.target.closest && e.target.closest("button, a, summary")) return;
        if (document.querySelector("[aria-modal='true']") && e.key !== "?") return;
        const fn = ref.current[e.key];
        if (fn) { e.preventDefault(); fn(e); }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, []);
  }

  // Presets picked in the quick search (search.js). load(preset) returns true if this page can show it;
  // otherwise the link is followed. { kind: "nozzle", name: "Choked CD" }
  function useSearchPresets(load) {
    const ref = useRef(load); ref.current = load;
    useEffect(() => {
      const f = e => { if (ref.current(e.detail)) e.preventDefault(); };
      window.addEventListener("eulerlab-preset", f);
      return () => window.removeEventListener("eulerlab-preset", f);
    }, []);
  }

  // The name in ?preset=, or null. It is taken out of the address, so a reload after
  // choosing something else doesn't bring the old preset back.
  function takePresetParam() {
    const name = new URLSearchParams(location.search).get("preset");
    if (name != null) { try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) { /* file:// may refuse */ } }
    return name;
  }

  // ---------- Colour bar for a field view ----------
  function Colorbar({ lo, hi, label }) {
    return h("div", { className: "colorbar" },
      h("span", { className: "muted" }, label),
      h("span", null, fmt(lo, 3)),
      h("i", { className: "colorbar-ramp" }),
      h("span", null, fmt(hi, 3)));
  }

  const COARSE_POINTER = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);   // touch screens
  // ---------- Probe readout (values at the hovered position) ----------
  function Probe({ items, where }) {
    if (!items) return h("div", { className: "probe muted" }, COARSE_POINTER ? "drag sideways across a plot or the field to probe values"
                                                                             : "hover a plot or the field to probe values");
    return h("div", { className: "probe" },
      h("span", { className: "muted" }, where),
      items.map(([k, v]) => h("span", { key: k }, h("span", { className: "muted" }, k + " "), fmt(v))));
  }

  // ---------- Short confirmations ("Case saved: Sod.json") ----------
  // One at a time, read out by screen readers, gone after a few seconds. Errors stay in the page's own alert.
  const NOTIFY_MS = 3500;
  let noteBox = null, noteTimer = null;
  function notify(text) {
    if (!noteBox) {
      noteBox = document.createElement("div");
      noteBox.className = "notes"; noteBox.setAttribute("role", "status");
      document.body.appendChild(noteBox);
    }
    clearTimeout(noteTimer);
    const n = document.createElement("div");
    n.className = "note-pop"; n.textContent = text;
    noteBox.replaceChildren(n);
    noteTimer = setTimeout(() => {
      n.classList.add("closing");
      noteTimer = setTimeout(() => n.remove(), EXIT_MS);
    }, NOTIFY_MS);
  }

  // ---------- Files: download text, pick a local text file ----------
  function downloadText(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime || "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify((/\.json$/.test(name) ? "Case saved: " : /\.csv$/.test(name) ? "CSV exported: " : "Saved: ") + name);
  }
  function pickTextFile(accept) {
    return new Promise((resolve, reject) => {
      const inp = document.createElement("input");
      inp.type = "file"; inp.accept = accept || "";
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return reject(new Error("No file chosen"));
        f.text().then(text => resolve({ name: f.name, text }), reject);
      };
      inp.click();
    });
  }
  // Rows of a CSV / whitespace table whose cells are all numbers (headers skipped).
  function numericTable(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      const cells = line.trim().split(/[\s,;]+/).filter(Boolean).map(Number);
      if (cells.length >= 2 && cells.every(Number.isFinite)) rows.push(cells);
    }
    return rows;
  }

  // ---------- Drive a generator in time slices between animation frames ----------
  // onYield(value) after each slice; onDone(result) / onError(err). Returns cancel().
  function runSliced(gen, onYield, onDone, onError, sliceMs) {
    let dead = false, raf = null;
    const budget = sliceMs || 12;
    const tick = () => {
      raf = null;
      if (dead) return;
      const t0 = performance.now();
      try {
        let last;
        while (performance.now() - t0 < budget) {
          const r = gen.next();
          if (r.done) { onDone(r.value); return; }
          last = r.value;
        }
        if (last !== undefined) onYield(last);
      } catch (e) { onError(e); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { dead = true; if (raf) cancelAnimationFrame(raf); };
  }

  // ---------------- Accounts (Phase 2): UI only, all calls go through EulerAccount (account.js) ----------------
  const _acct = () => (window.EulerAccount && window.EulerAccount.isEnabled() ? window.EulerAccount : null);

  // { enabled, ready, user }: enabled is false when accounts are off, so callers render nothing.
  function useAccountUser() {
    const A = _acct();
    const [state, setState] = useState({ enabled: !!A, ready: false, user: null });
    useEffect(() => {
      if (!A) return undefined;
      let off = () => {}, dead = false;
      A.ready().then(() => {
        if (dead) return;
        setState({ enabled: true, ready: true, user: A.user() });
        off = A.onChange(user => setState({ enabled: true, ready: true, user }));
      }).catch(() => { if (!dead) setState({ enabled: false, ready: true, user: null }); });   // backend down: hide accounts
      return () => { dead = true; off(); };
    }, []);
    return state;
  }

  // Top-bar link: "Sign in" when signed out, "Projects" when signed in. Nothing while accounts are off.
  function AccountButton({ next }) {
    const { enabled, ready, user } = useAccountUser();
    if (!enabled || !ready) return null;
    return user
      ? h("a", { className: "btn ghost account-link", href: "projects.html", title: "Signed in as " + (user.email || "") }, "Projects")
      : h("a", { className: "btn ghost account-link", href: "login.html?next=" + encodeURIComponent(next || "lab.html") }, "Sign in");
  }

  const WORKSPACE_LABELS = { shocktube: "Shock tube", nozzle: "Nozzle", facility: "Facility", verify: "Verify", "2d": "2D" };

  // Pick a saved project. onPick(row) receives the full row, including case_json.
  function CloudCaseDialog({ open, onClose, onPick }) {
    const [list, setList] = useState(null);
    const [err, setErr] = useState(null);
    const [busy, setBusy] = useState(null);
    useEffect(() => {
      if (!open) return;
      setList(null); setErr(null);
      const A = _acct();
      if (!A) { setErr("Accounts aren’t available here."); return; }
      A.listProjects().then(setList).catch(e => setErr(e.message));
    }, [open]);
    const boxRef = useDialogFocus(open, onClose), { shown, closing } = useExit(open);
    if (!shown) return null;
    const pick = p => {
      setBusy(p.id);
      _acct().getProject(p.id).then(row => { setBusy(null); onPick(row); }).catch(e => { setBusy(null); setErr(e.message); });
    };
    const when = iso => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    return h("div", { className: "drawer-backdrop" + closing, onClick: onClose },
      h("div", { ref: boxRef, className: "dialog", role: "dialog", "aria-modal": open, "aria-label": "Open a saved project", onClick: e => e.stopPropagation() },
        h("button", { className: "btn icon drawer-close", onClick: onClose, "aria-label": "Close" }, "×"),
        h("h2", null, "Open from cloud"),
        err ? h("div", { className: "alert" }, err) : null,
        !list && !err ? h("p", { className: "note" }, "Loading your projects…") : null,
        list && !list.length ? h("p", { className: "note" }, "No saved projects yet. Use ", h("b", null, "Save to cloud"), " to keep one.") : null,
        list && list.length ? h("ul", { className: "project-list" },
          list.map(p => h("li", { key: p.id },
            h("button", { className: "project-item", onClick: () => pick(p), disabled: !!busy },
              h("b", null, p.name),                                   // React escapes text: names are never HTML
              h("span", null, (WORKSPACE_LABELS[p.workspace] || p.workspace) + " · " + when(p.updated_at) + (busy === p.id ? " · opening…" : "")))))) : null,
        h("p", { className: "note" }, h("a", { href: "projects.html" }, "Manage projects"))));
  }

  // ---------------- AI assistant (Phase 3): UI only, all calls go through EulerAssistant (assistant.js) ----------------
  function _ai() { return window.EulerAssistant && window.EulerAssistant.isEnabled() ? window.EulerAssistant : null; }

  const AI_MODES = [
    { value: "explain", label: "Explain", hint: "Ask what happened in the run on screen and why.", placeholder: "Your question" },
    { value: "setup", label: "Set up", hint: "Describe a case in plain words, for example: helium driver into argon at 5 kPa, I want T₅ of 1500 K. You see the setup before it is loaded.",
      placeholder: "Describe the case" },
    { value: "tutor", label: "Tutor", hint: "Get hints and questions that help you work it out yourself. The tutor won’t give the final number.", placeholder: "What are you working on?" },
  ];

  // "Bring your own key": the key stays in this browser (assistant.js).
  function OwnKeyForm({ onDone }) {
    const [key, setKey] = useState("");
    const [age, setAge] = useState(false);
    const [err, setErr] = useState(null);
    const save = e => {
      e.preventDefault();
      try { _ai().setOwnKey(key, { ageConfirmed: age }); onDone(); } catch (e2) { setErr(e2.message); }
    };
    return h("form", { className: "own-key", onSubmit: save },
      h("b", null, "Use your own Gemini key"),
      h("p", { className: "note" }, "The key is stored in this browser only and sent only to Google, never to us. Don’t do this on a shared computer. On Google’s free tier, Google may use your questions to improve its products, and people may read them."),
      h("input", { type: "password", autoComplete: "off", spellCheck: false, value: key, placeholder: "Gemini API key", "aria-label": "Gemini API key", onChange: e => setKey(e.target.value) }),
      h("label", null, h("input", { type: "checkbox", checked: age, onChange: e => setAge(e.target.checked) }), h("span", null, "I am 18 or older")),
      err ? h("div", { className: "alert" }, err) : null,
      h("div", { className: "own-key-actions" },
        h("button", { type: "submit", className: "btn btn-primary", disabled: !key.trim() }, "Save key"),
        h("button", { type: "button", className: "btn", onClick: onDone }, "Cancel")));
  }

  // Side panel beside the results. getContext() returns what the workspace shows now (see summarizeResults), or null.
  // onLoadCase(case) loads a validated case from "Set up"; it runs only when the user presses the button.
  // only: lock the panel to one mode (assignments: "tutor").
  function AssistantPanel({ open, onClose, getContext, onLoadCase, next, only }) {
    const { enabled, ready, user } = useAccountUser();
    const [ownKey, setOwnKey] = useState(() => !!_ai() && _ai().hasOwnKey());
    const [keyForm, setKeyForm] = useState(false);
    const [picked, setMode] = useState("explain"), mode = only || picked;
    const [chats, setChats] = useState({});                // per mode: { role: "user" | "model", text, truncated, setup }
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [usage, setUsage] = useState(null);
    const endRef = useRef(null), boxRef = useRef(null);
    const { shown, closing } = useExit(open);
    const messages = chats[mode] || [], M = AI_MODES.find(m => m.value === mode);
    useEffect(() => { if (open && boxRef.current) boxRef.current.focus(); }, [open, mode]);
    useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: "nearest" }); }, [chats, mode, busy, err]);
    useEffect(() => {
      if (!open) return undefined;
      const onKey = e => { if (e.key === "Escape") onClose(); };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open]);
    if (!shown || !_ai()) return null;

    const patch = f => setChats(c => Object.assign({}, c, { [mode]: f(c[mode] || []) }));
    const send = q => {
      if (busy) return;
      setErr(null); setBusy(true); setText("");
      patch(m => m.concat({ role: "user", text: q || "Explain this run." }));
      _ai().ask({ mode, question: q, messages, context: getContext() })
        .then(r => {
          if (r.limit) setUsage({ used: r.used, limit: r.limit });
          if (mode !== "setup") return patch(m => m.concat({ role: "model", text: r.text, truncated: r.truncated }));
          const s = _ai().caseFromReply(r.text);           // throws if the case is not valid
          return patch(m => m.concat({ role: "model", text: s.note || "Here is the setup.", setup: s.case && s }));
        })
        .catch(e => { patch(m => m.slice(0, -1)); setText(q); setErr(e.message); })   // give the question back
        .finally(() => setBusy(false));
    };
    const submit = e => { e.preventDefault(); if (text.trim()) send(text.trim()); };
    const onKeyDown = e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); };
    const switchMode = v => { if (!busy) { setMode(v); setErr(null); } };

    const setupCard = s => h("div", { className: "setup-card" },
      h("b", null, s.case.name), h("span", { className: "note" }, WORKSPACE_LABELS[s.case.kind]),
      _ai().describeCase(s.case).map((l, i) => h("div", { key: i }, l)),
      s.solved ? h("div", null, s.solved) : null,
      h("button", { className: "btn", onClick: () => onLoadCase(s.case) }, "Load in the lab"));

    return h("aside", { className: "assistant" + closing, role: "dialog", "aria-label": "AI assistant" },
      h("div", { className: "assistant-head" },
        h("h2", null, "Ask AI"),
        messages.length ? h("button", { className: "btn ghost", onClick: () => { patch(() => []); setErr(null); }, disabled: busy }, "New chat") : null,
        h("button", { className: "btn icon ghost", onClick: onClose, "aria-label": "Close" }, "×")),
      keyForm ? h("div", { className: "assistant-log" }, h(OwnKeyForm, { onDone: () => { setOwnKey(_ai().hasOwnKey()); setKeyForm(false); setErr(null); } }))
      : enabled && !ready && !ownKey ? h("p", { className: "note" }, "Loading…")
      : !user && !ownKey ? h("div", { className: "assistant-log" },
          h("p", null, enabled ? "Sign in to ask questions about your runs, or use your own Gemini key. The assistant is for people aged 18 or older."
                               : "Add your own Gemini key to ask questions about your runs. The assistant is for people aged 18 or older."),
          enabled ? h("a", { className: "btn", href: "login.html?next=" + encodeURIComponent(next || "lab.html") }, "Sign in") : null,
          h("button", { className: "btn", onClick: () => setKeyForm(true) }, "Use my own key"))
      : h(React.Fragment, null,
          only ? h("p", { className: "note" }, "This is an assignment, so the assistant gives hints only.")
               : h("div", { className: "assistant-modes" }, h(Segmented, { value: mode, onChange: switchMode, options: AI_MODES, label: "Assistant mode" })),
          h("div", { className: "assistant-log", "aria-live": "polite" },
            !messages.length ? h("p", { className: "note" }, M.hint) : null,
            messages.map((m, i) => h("div", { key: i, className: "bubble " + m.role },     // plain text: React escapes it
              m.text, m.truncated ? h("span", { className: "note" }, " (The answer was cut short.)") : null,
              m.setup ? setupCard(m.setup) : null)),
            busy ? h("div", { className: "bubble model busy" }, "Thinking…") : null,
            err ? h("div", { className: "alert" }, err) : null,
            h("div", { ref: endRef })),
          h("form", { className: "assistant-form", onSubmit: submit },
            mode === "explain" && !messages.length ? h("button", { type: "button", className: "btn", onClick: () => send(""), disabled: busy }, "Explain this run") : null,
            h("textarea", { ref: boxRef, rows: 2, value: text, maxLength: 2000, placeholder: M.placeholder, "aria-label": M.placeholder,
                            onChange: e => setText(e.target.value), onKeyDown }),
            h("button", { type: "submit", className: "btn btn-primary", disabled: busy || !text.trim() }, "Send"),
            h("p", { className: "note" }, "Answers can be wrong; check them against the plots. Your question, this setup and a short summary of the results go to Google’s Gemini, so leave out anything confidential. ",
              h("a", { href: "privacy.html" }, "Privacy"),
              ownKey ? " · Using your own key, kept in this browser. " : usage ? " · " + usage.used + " of " + usage.limit + " used today · " : " · ",
              ownKey ? h("button", { type: "button", className: "linklike", onClick: () => { _ai().clearOwnKey(); setOwnKey(false); } }, "Remove key")
                     : h("button", { type: "button", className: "linklike", onClick: () => setKeyForm(true) }, "Use my own key")))));
  }

  // Links from the labs to the rest of the site, at the end of each workspace.
  const SITE_LINKS = [["learn/index.html", "Learn"], ["calculators/index.html", "Calculators"], ["teach.html", "Teach"],
                      ["validation.html", "Validation"], ["about.html", "About"], ["privacy.html", "Privacy"], ["terms.html", "Terms"]];
  function SiteLinks() {
    return h("nav", { className: "site-links", "aria-label": "Site" }, SITE_LINKS.map(([href, label]) => h("a", { key: href, href }, label)));
  }

  window.LabUI = {
    THEME, readTheme, setTheme, currentTheme, useThemeVersion, fmt, niceTicks, CMAP, colormap,
    Player, usePlayer, fitCanvas, useCanvas, probeSlider, probeText, useSmoothRange, finiteRange, drawPlot, useShortcuts,
    NumField, SelectField, Section, Segmented, Toggle, PlotCard, Transport, TopBar, PageHead, SummaryCard, ColumnChart, binMeans, HelpDrawer, SettingsDrawer, SiteLinks, Colorbar, Probe,
    downloadText, notify, useSearchPresets, takePresetParam, pickTextFile, numericTable, runSliced, useAccountUser, AccountButton, CloudCaseDialog, AssistantPanel
  };
})();
