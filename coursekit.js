/* ============================================================
   coursekit.js: shared pieces of the course pages (courses.html, course.html,
   assign.html, assignment.html). UI helpers and score tables; no math, and no
   server calls of its own (account.js makes those). Global: EulerCourse.
     el(tag, props, ...children)   DOM element; text is always textContent
     start(load)                   sign-in gate: shows data-view off / loading / out / in
     show(view), msg(id, text, kind), when(iso)
     scoreTable(course)            { heads, rows } from EulerAccount.getCourse
     scoresCSV(course)             the same as CSV, safe to open in a spreadsheet
   ============================================================ */
(function (root) {
  "use strict";

  function scoreTable(course) {
    const by = {};
    for (const s of course.submissions) (by[s.student] = by[s.student] || {})[s.assignment_id] = s;
    const total = course.assignments.reduce((n, a) => n + a.questions.length, 0);
    return {
      total,
      heads: course.assignments.map(a => ({ id: a.id, title: a.title, of: a.questions.length })),
      rows: course.members.map(m => {
        const cells = course.assignments.map(a => { const s = (by[m.student] || {})[a.id]; return s ? s.correct_count : null; });   // null: not started
        return { student: m.student, name: m.display_name, cells, sum: cells.reduce((n, c) => n + (c || 0), 0) };
      }),
    };
  }

  // A cell starting with = + - @ would run as a formula in a spreadsheet: names are user text.
  function _cell(v) {
    let s = v == null ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s;
  }
  function scoresCSV(course) {
    const t = scoreTable(course);
    return [["Student", ...t.heads.map(h => h.title + " (of " + h.of + ")"), "Total (of " + t.total + ")"]]
      .concat(t.rows.map(r => [r.name, ...r.cells, r.sum])).map(r => r.map(_cell).join(",")).join("\r\n") + "\r\n";
  }

  const api = { scoreTable, scoresCSV };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  // ---------- browser side ----------
  const $ = id => document.getElementById(id);
  function el(tag, props, ...children) {
    const e = document.createElement(tag), p = props || {};
    for (const k of Object.keys(p)) {
      if (k === "class") e.className = p[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), p[k]);
      else if (k in e && k !== "list") e[k] = p[k];
      else e.setAttribute(k, p[k]);
    }
    e.append(...children.filter(c => c != null));      // strings become text nodes, never HTML
    return e;
  }
  function show(view) { document.querySelectorAll("[data-view]").forEach(e => { e.hidden = e.dataset.view !== view; }); }
  function msg(id, text, kind) { const e = $(id); e.textContent = text || ""; e.className = "msg" + (kind ? " " + kind : ""); e.hidden = !text; }
  const when = iso => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  // Runs load() for a signed-in user; otherwise explains why the page is empty.
  function start(load) {
    const A = root.EulerAccount, off = t => { $("offText").textContent = t; show("off"); };
    if (!A || !A.isEnabled()) {
      return off(location.protocol === "file:" ? "Courses don’t work when the page is opened as a local file. Everything else in the lab does."
                                               : "Accounts aren’t switched on for this site yet, so there are no courses. The practice questions on the Teach page work without one.");
    }
    const here = location.pathname.split("/").pop() + location.search, link = $("signin");
    if (link) link.href = "login.html?next=" + encodeURIComponent(here);
    let shown = null;                                   // token refreshes also fire onChange: load once per user
    const onUser = async user => {
      if (!user) { shown = null; return show("out"); }
      if (shown === user.id) return;
      shown = user.id;
      try { await load(user); show("in"); } catch (e) { off(e.message); }
    };
    A.ready().then(() => { onUser(A.user()); A.onChange(onUser); }).catch(e => off(e.message));
  }

  root.EulerCourse = Object.assign({ el, show, msg, when, start }, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
