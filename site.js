/* ============================================================
   site.js: shared behaviour for the static site pages
   (start page, learn/, calculators/, validation, about, legal, 404).
   UI only, no math, no dependencies. The lab pages use labui.js instead.

   - Theme toggle: any <button data-theme-toggle> flips light / dark and
     remembers the choice in localStorage["eulerlab-theme"] (the same key
     the labs use). The pre-paint bootstrap stays inline in each page's
     <head>, so there is no flash of the wrong theme.
   - After every theme change it fires a "eulerlab-theme" event on window,
     so a page that draws on canvas (the start page's hero) can redraw.
   - Keeps <meta name="theme-color"> in step with the page background.
   ============================================================ */
(function () {
  "use strict";
  if (typeof document === "undefined") return;

  const THEME_KEY = "eulerlab-theme";
  const root = document.documentElement;
  const darkQuery = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  const current = () => root.dataset.theme || (darkQuery && darkQuery.matches ? "dark" : "light");

  const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  function paint() {
    const t = current(), next = t === "dark" ? "light" : "dark";
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => {
      btn.innerHTML = t === "dark" ? SUN : MOON;
      btn.title = "Switch to " + next + " theme";
      btn.setAttribute("aria-label", "Switch to " + next + " theme");
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
    window.dispatchEvent(new Event("eulerlab-theme"));
  }

  function toggle() {
    const next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* private mode: not remembered */ }
    paint();
  }

  function init() {
    document.querySelectorAll("[data-theme-toggle]").forEach(btn => btn.addEventListener("click", toggle));
    if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener("change", paint);
    paint();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
