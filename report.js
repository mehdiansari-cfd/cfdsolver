/* ============================================================
   report.js  —  printable report of a 1D run (global EulerReport)
   ------------------------------------------------------------
     reportRows(summary)   [[section, label, value]] from EulerAssistant.summarizeResults (pure)
     printReport(d)        fills #print-report, switches to the light colours, opens the
                           browser's print dialog ("Save as PDF" makes the file), then restores
   d is what each workspace leaves in aiContext.current(). Nothing leaves the browser.
   The print layout is the @media print block in lab.css.
   Load after assistant.js and labui.js.
   ============================================================ */
(function (root) {
  "use strict";
  const LABELS = {
    t: "time shown", tEnd: "end time", rho: "ρ", u: "u", p: "p", T: "T", M: "Mach number", mdot: "mass flow", pStar: "p*", uStar: "u*",
    simulated: "Simulated fields", time: "Time", exactRiemann: "Exact Riemann solution", simulatedExit: "Simulated exit",
    exactQuasi1D: "Exact quasi-1D solution", withBoundaryLayer: "With boundary layer", analysis: "Shock-tube analysis",
    densityL1DifferenceFromExact: "density difference from exact (mean, relative to peak)", backPressureRatio: "p_b/p₀", xShock: "shock position",
    xThroat: "throat position", chokedBelowPbOverP0: "chokes below p_b/p₀", shockAtExitPbOverP0: "shock at exit at p_b/p₀", designPbOverP0: "design p_b/p₀",
    incidentShockMach: "incident shock Mach number", reflectedShockMach: "reflected shock Mach number", state2: "state 2", state3: "state 3", state5: "state 5",
  };
  const label = k => LABELS[k] || k.replace(/([a-z])([A-Z])/g, (_, a, b) => a + " " + b.toLowerCase());
  const show = v => (typeof v === "number" ? String(+v.toPrecision(5)) : String(v));

  function reportRows(summary) {
    const rows = [];
    const walk = (section, path, o) => {
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (v == null || k === "warnings") continue;
        if (typeof v !== "object") rows.push([section, path.concat(label(k)).join(", "), show(v)]);
        else if (typeof v.min === "number" && typeof v.max === "number") rows.push([section, path.concat(label(k)).join(", "), show(v.min) + " to " + show(v.max)]);
        else if (section === "Run") walk(label(k), [], v);
        else walk(section, path.concat(label(k)), v);
      }
    };
    walk("Run", [], summary);
    return rows;
  }

  function fill(box, d) {
    const summary = root.EulerAssistant.summarizeResults(d);
    const el = (tag, text, parent) => { const e = document.createElement(tag); if (text != null) e.textContent = text; (parent || box).appendChild(e); return e; };
    box.textContent = "";
    el("h1", (d.case.name || "Untitled case") + ": " + { shocktube: "shock tube", nozzle: "quasi-1D nozzle", facility: "shock-tube facility" }[d.case.kind]);
    el("p", "Euler’s Lab report, " + new Date().toLocaleDateString("en-CA") + ". Second-order finite-volume Euler solver (MUSCL with minmod, SSP-RK2).");
    let body = null, last = null;
    for (const [section, name, value] of reportRows(summary)) {
      if (section !== last) { el("h2", section); body = el("tbody", null, el("table")); last = section; }
      const tr = el("tr", null, body); el("td", name, tr); el("td", value, tr);
    }
    if (summary.warnings && summary.warnings.length) { el("h2", "Read with care"); const ul = el("ul"); summary.warnings.forEach(w => el("li", w, ul)); }
    el("h2", "Case file"); el("p", "Save this as case.json and open it in the lab with Load case."); el("pre", JSON.stringify(d.case, null, 1));
  }

  function printReport(d) {
    if (!d) return;
    let box = document.getElementById("print-report");
    if (!box) { box = document.createElement("section"); box.id = "print-report"; document.body.insertBefore(box, document.body.firstChild); }
    fill(box, d);
    const html = document.documentElement, before = html.dataset.theme;
    // Paper is white: canvases redraw in the light colours. The saved theme choice isn't touched.
    const paint = t => { if (t) html.dataset.theme = t; else delete html.dataset.theme; root.LabUI.readTheme(); root.dispatchEvent(new Event("eulerlab-theme")); };
    paint("light");
    root.addEventListener("afterprint", () => { paint(before); box.remove(); }, { once: true });
    setTimeout(() => root.print(), 150);                       // two or three frames for the redraw
  }

  const api = { reportRows, printReport };
  root.EulerReport = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
