/* ============================================================
   search.js: quick search (Ctrl+K / Cmd+K, or any [data-search] button).

   Jumps to a workspace, preset, tutorial, calculator, exercise or page.
   The list is fixed and searched in the browser: nothing typed is sent
   anywhere. test.js checks that every link exists and that the presets
   are exactly the ones in the solver files.

   A preset opens as lab.html?preset=<name>#<workspace>. If the page on
   screen can load it itself, it cancels the "eulerlab-preset" event and
   nothing reloads (useSearchPresets in labui.js).

   UI only: no math, no dependencies. Browser global EulerSearch plus a
   CommonJS export of the list and the matching for test.js.
   ============================================================ */
(function (root) {
  "use strict";

  const page = (title, type, href, words) => ({ title, type, href, words: words || "" });
  const PAGES = [
    page("Shock tube", "Workspace", "lab.html#shocktube", "1d lab riemann simulator"),
    page("Nozzle", "Workspace", "lab.html#nozzle", "1d lab quasi-1d throat simulator"),
    page("Facility", "Workspace", "lab.html#facility", "shock tube design reflected tailoring test time"),
    page("Verify", "Workspace", "lab.html#verify", "order of accuracy convergence gci grid"),
    page("2D field", "Workspace", "index2d.html", "two-dimensional lab simulator"),
    page("Normal shock relations", "Tutorial", "learn/normal-shock.html", "learn mach pressure ratio"),
    page("The Sod shock tube", "Tutorial", "learn/sod-shock-tube.html", "learn riemann rarefaction contact"),
    page("The shock-tube equation", "Tutorial", "learn/shock-tube-equation.html", "learn driver driven mach"),
    page("Reflected shocks", "Tutorial", "learn/reflected-shock.html", "learn tailoring test time end wall"),
    page("Nozzle flow regimes", "Tutorial", "learn/nozzle-flow-regimes.html", "learn choked converging diverging back pressure"),
    page("Normal shock calculator", "Calculator", "calculators/normal-shock.html", "mach total pressure ratio"),
    page("Isentropic flow calculator", "Calculator", "calculators/isentropic.html", "mach area ratio stagnation total"),
    page("Shock tube calculator", "Calculator", "calculators/shock-tube.html", "driver driven reflected test time"),
    page("Sod shock tube exercise", "Exercise", "practice.html?m=sod", "practice questions teach"),
    page("Nozzle sweep exercise", "Exercise", "practice.html?m=nozzle-sweep", "practice questions teach"),
    page("Reflected shock exercise", "Exercise", "practice.html?m=reflected-shock", "practice questions teach"),
    page("All tutorials", "Page", "learn/index.html", "learn"),
    page("All calculators", "Page", "calculators/index.html"),
    page("Teach", "Page", "teach.html", "instructor course class exercises"),
    page("Validation", "Page", "validation.html", "tests accuracy sajben diffuser experiment"),
    page("About", "Page", "about.html", "methods references cite citation"),
    page("Contact", "Page", "contact.html", "report a bug feedback wrong number"),
    page("Privacy", "Page", "privacy.html", "data cookies"),
    page("Terms", "Page", "terms.html", "licence license")
  ];
  const PRESETS = {
    shocktube: ["Sod", "Lax", "123 problem", "Strong shock", "Blast wave", "Air 10:1 bar", "He → air (two gases)", "Hot CO₂ (γ(T) matters)"],
    nozzle: ["Subsonic CD", "Choked CD", "Normal Shock", "Full Supersonic CD", "Convergent", "Divergent", "Air tunnel M2 (SI)", "Hot exhaust CH₄–air (SI)"],
    facility: ["He → N₂, tailored (Ms 3.34)", "He → Ar, kinetics (Ms 2.8)", "H₂ → N₂ (Ms 4.0)", "air → air, weak (Ms 1.4)"],
    "2d": ["Sod-radial", "2D Riemann (config 3)", "Sedov blast", "Kelvin-Helmholtz"]
  };
  const PRESET_TYPE = { shocktube: "Shock tube preset", nozzle: "Nozzle preset", facility: "Facility preset", "2d": "2D preset" };
  const presetHref = (kind, name) => (kind === "2d" ? "index2d.html" : "lab.html") + "?preset=" + encodeURIComponent(name) + (kind === "2d" ? "" : "#" + kind);

  const ITEMS = PAGES.concat(...Object.keys(PRESETS).map(kind => PRESETS[kind].map(name =>
    ({ title: name, type: PRESET_TYPE[kind], href: presetHref(kind, name), words: PRESET_TYPE[kind], preset: { kind, name } }))));
  const SHOWN_FIRST = PAGES.filter(p => /Workspace|Tutorial|Calculator/.test(p.type));   // before anything is typed
  const MAX_RESULTS = 12;

  // "He → N₂" and "he n2" become the same words.
  const words = s => s.normalize("NFKD").toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
  const INDEX = ITEMS.map(item => ({ item, title: words(item.title), more: words(item.type + " " + item.words) }));

  // Every typed word must start a word of the entry; words in the title count more.
  function find(query) {
    const q = words(query);
    if (!q.length) return SHOWN_FIRST;
    const hits = [];
    INDEX.forEach((e, order) => {
      let score = 0;
      for (const w of q) {
        const inTitle = e.title.findIndex(t => t.startsWith(w));
        if (inTitle >= 0) score += inTitle === 0 ? 3 : 2;
        else if (e.more.some(t => t.startsWith(w))) score += 1;
        else return;
      }
      if (q.join(" ") === e.title.join(" ")) score += 3;      // the exact name comes first
      hits.push({ item: e.item, score, order });
    });
    return hits.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, MAX_RESULTS).map(h => h.item);
  }

  const api = { ITEMS, PRESETS, find };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---------- The search box ----------
  const SITE = new URL(".", document.currentScript.src);   // works from learn/ and over file://
  const EXIT_MS = 120;                                     // lab.css, .search.closing
  let box = null, input, list, empty, results = [], at = 0;

  function el(tag, attrs, parent) {
    const n = document.createElement(tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function build() {
    box = el("dialog", { class: "search", "aria-label": "Search", "aria-modal": "true" });
    input = el("input", { type: "text", class: "search-input", role: "combobox", "aria-expanded": "true", "aria-controls": "search-list",
      "aria-autocomplete": "list", "aria-label": "Search presets, tutorials and calculators", placeholder: "Search presets, tutorials, calculators",
      autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "go" }, box);
    list = el("div", { class: "search-list", id: "search-list", role: "listbox", "aria-label": "Results" }, box);
    empty = el("p", { class: "search-empty", role: "status" }, box);
    input.addEventListener("input", () => { at = 0; render(); });
    input.addEventListener("keydown", onKey);
    box.addEventListener("click", e => { if (e.target === box) close(); });          // outside the panel
    box.addEventListener("cancel", e => { e.preventDefault(); close(); });
    document.body.appendChild(box);
  }
  function render() {
    results = find(input.value);
    list.textContent = "";
    results.forEach((r, i) => {
      const a = el("a", { role: "option", id: "search-" + i, href: new URL(r.href, SITE).href, tabindex: "-1" }, list);
      el("span", {}, a).textContent = r.title;
      el("span", { class: "search-type" }, a).textContent = r.type;
      a.addEventListener("click", e => { if (!(e.ctrlKey || e.metaKey || e.shiftKey)) choose(r, e); });
      a.addEventListener("pointermove", () => { if (at !== i) { at = i; mark(); } });
    });
    empty.textContent = results.length ? "" : "Nothing found. Try “nozzle”, “Sod” or “calculator”.";
    mark();
  }
  function mark() {
    Array.from(list.children).forEach((a, i) => a.setAttribute("aria-selected", i === at ? "true" : "false"));
    if (results.length) input.setAttribute("aria-activedescendant", "search-" + at); else input.removeAttribute("aria-activedescendant");
  }
  function onKey(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && results.length) {
      e.preventDefault(); at = (at + step + results.length) % results.length; mark();
      list.children[at].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && !e.isComposing && results[at]) { e.preventDefault(); list.children[at].click(); }
  }
  function choose(r, e) {
    if (r.preset && !window.dispatchEvent(new CustomEvent("eulerlab-preset", { detail: r.preset, cancelable: true }))) e.preventDefault();
    close();
  }
  function open() {
    if (!box) build();
    if (box.open || document.querySelector("[aria-modal='true']:not(.search)")) return;   // one dialog at a time
    input.value = ""; at = 0; render();
    box.showModal(); list.scrollTop = 0; input.focus();
  }
  function close() {
    if (!box.open || box.classList.contains("closing")) return;
    const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.classList.add("closing");
    setTimeout(() => { box.classList.remove("closing"); box.close(); }, still ? 0 : EXIT_MS);   // close() returns the focus
  }
  window.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); box && box.open ? close() : open(); }
  });
  document.addEventListener("click", e => { if (e.target.closest && e.target.closest("[data-search]")) open(); });
  root.EulerSearch = Object.assign(api, { open, close });
})(typeof window !== "undefined" ? window : globalThis);
