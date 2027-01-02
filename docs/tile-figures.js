// Small figures for the tiles on the start page, learn/, calculators/ and teach.html, computed from the
// math files (the measured Sajben shock position is the one in validation.html). Rewrites what sits between <!-- fig:name --> and <!-- /fig --> in place.
// Run after changing a figure: node docs/tile-figures.js
"use strict";
const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
const { exactRiemann, initState, stepUntil, extract } = require("../solver"), { initNozzleState, quasi1DSolution } = require("../nozzle");
const { gasModel, gasSound } = require("../gas");
const { facilityAnalysis, facilityDesignP4 } = require("../facility"), { normalShock, areaRatio } = require("../calc");

const W = 320, H = 120, PAD = 6, POINTS = 120;
const range = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
// curves: [{ pts: [[x, y]], cls }]; cls: s (solid), r (reference, dashed), f (fine dotted)
function figure(label, x0, x1, y0, y1, curves) {
  const X = x => (PAD + (x - x0) / (x1 - x0) * (W - 2 * PAD)).toFixed(1), Y = y => (H - PAD - (y - y0) / (y1 - y0) * (H - 2 * PAD)).toFixed(1);
  const inside = p => p[1] >= y0 - 1e-9 && p[1] <= y1 + 1e-9;
  return `<svg class="fig" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"><path class="ax" d="M0 ${H - 1}H${W}"/>` +
    curves.map(c => `<path class="${c.cls}" d="M${c.pts.filter(inside).map(p => X(p[0]) + " " + Y(p[1])).join("L")}"/>`).join("") + "</svg>";
}

// Rounded columns from zero. rows: [label, value, text over the column, filled?]
const COL_H = 190, COL_W = 64;
function columns(label, rows) {
  const slot = 480 / rows.length, top = Math.max(...rows.map(r => r[1])), w = Math.min(COL_W, slot * 0.62);
  return `<svg class="fig cols" viewBox="0 0 480 ${COL_H}" role="img" aria-label="${label}">` + rows.map(([name, v, text, on], i) => {
    const h = Math.max(4, v / top * (COL_H - 58)), x = (i + 0.5) * slot, y = COL_H - 26 - h;
    return `<rect class="${on ? "on" : ""}" x="${(x - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(16, h / 2).toFixed(1)}"/>` +
      `<text class="v" x="${x.toFixed(1)}" y="${(y - 9).toFixed(1)}">${text}</text><text x="${x.toFixed(1)}" y="${COL_H - 6}">${name}</text>`;
  }).join("") + "</svg>";
}
const sodErrors = [50, 100, 200, 400, 800].map(N => {
  let s = initState({ N, L: 1, gamma: 1.4, diaphragm: 0.5, leftState: { rho: 1, u: 0, p: 1 }, rightState: { rho: 0.125, u: 0, p: 0.1 }, bcType: "transmissive", flux: "HLLC", cfl: 0.4 });
  s = stepUntil(s, 0.2);
  const q = extract(s), e = exactRiemann({ rho: 1, u: 0, p: 1 }, { rho: 0.125, u: 0, p: 0.1 }, 1.4, 0.5, s.t, q.x);
  let d = 0, t = 0; q.rho.forEach((r, i) => { d += Math.abs(r - e.rho[i]); t += e.rho[i]; });
  return [N + " cells", 100 * d / t];
});

const T_ROOM = 300;   // K
const sound = [["CO₂", "CO2"], ["Ar", "Ar"], ["O₂", "O2"], ["air", "air"], ["N₂", "N2"], ["He", "He"], ["H₂", "H2"]].map(([n, k]) => [n, gasSound(gasModel(k), T_ROOM)]);

const xs = range(0, 1, 400), sod = exactRiemann({ rho: 1, u: 0, p: 1 }, { rho: 0.125, u: 0, p: 0.1 }, 1.4, 0.5, 0.2, xs);
const nozzle = pb => { const q = quasi1DSolution(initNozzleState({ N: 200, L: 1, gamma: 1.4, AR: 2, type: "CD", p0: 1, T0: 1, pb, flux: "HLLC", cfl: 0.4 })); return q.x.map((x, i) => [x, q.p[i]]); };
const fac = facilityAnalysis({ driver: "He", driven: "Ar", thermo: "thermally-perfect", p4: 140e3, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 });
const p4p1 = driver => range(1.2, 4, 40).map(Ms => {
  try { const d = facilityDesignP4({ driver, driven: "air", thermo: "calorically-perfect", p1: 1e3, T1: 300, T4: 300, L4: 3, L1: 6 }, Ms); return [Ms, Math.log10((d.p4 || d) / 1e3)]; } catch (e) { return [Ms, NaN]; }
}).filter(p => Number.isFinite(p[1]));

const FIGS = {
  errors: columns("Sod density error by grid: " + sodErrors.map(([n, v]) => n + " " + v.toFixed(2) + "%").join(", "), sodErrors.map(([n, v], i) => [n, v, v.toFixed(2) + "%", i === 4])),
  gases: columns("Speed of sound at 300 K in m/s: " + sound.map(([n, a]) => n + " " + a.toFixed(0)).join(", "), sound.map(([n, a], i) => [n, a, a.toFixed(0), i === 6])),
  sajben: columns("Shock position: measured 1.35 to 1.49 throat heights, Euler’s Lab with boundary layer 1.54, without it 2.53",
    [["measured", 1.42, "1.35–1.49", false], ["with boundary layer", 1.54, "1.54", true], ["without it", 2.53, "2.53", false]]),
  shock: figure("Pressure ratio and downstream Mach number across a normal shock, for upstream Mach 1 to 4", 1, 4, 0, 18.5, [
    { cls: "s", pts: range(1, 4, POINTS).map(M => [M, normalShock(M, 1.4).p21]) }, { cls: "r", pts: range(1, 4, POINTS).map(M => [M, normalShock(M, 1.4).T21]) }]),
  sod: figure("Density in the Sod shock tube: expansion, contact surface and shock", 0, 1, 0, 1.05, [{ cls: "s", pts: xs.map((x, i) => [x, sod.rho[i]]) }]),
  nozzle: figure("Pressure along a converging-diverging nozzle for four back pressures", 0, 1, 0, 1.02, [0.97, 0.85, 0.7, 0.09].map((pb, i) => ({ cls: i ? "s" : "r", pts: nozzle(pb) }))),
  xt: figure("Position-time diagram of a reflected-shock tube", -3, 6, 0, fac.times.testEnd * 1.1, fac.lines.map(l => ({ cls: { shock: "s", contact: "r" }[l.kind] || "f", pts: l.pts.map(p => [p.x, p.t]) }))),
  driver: figure("Driver pressure ratio needed against shock Mach number, for air and helium drivers", 1.2, 4, 0, 4, [{ cls: "r", pts: p4p1("air") }, { cls: "s", pts: p4p1("He") }]),
  area: figure("Area ratio against Mach number, with its minimum at Mach 1", 0.15, 3, 0.9, 4.3, [{ cls: "s", pts: range(0.15, 3, POINTS).map(M => [M, areaRatio(M, 1.4)]) }])
};

for (const f of ["index.html", "learn/index.html", "calculators/index.html", "teach.html"]) {
  const p = path.join(root, f);
  const out = fs.readFileSync(p, "utf8").replace(/<!-- fig:(\w+) -->[\s\S]*?<!-- \/fig -->/g, (_, k) => {
    if (!FIGS[k]) throw new Error(f + ": no figure " + k);
    return `<!-- fig:${k} -->${FIGS[k]}<!-- /fig -->`;
  });
  fs.writeFileSync(p, out);
}
