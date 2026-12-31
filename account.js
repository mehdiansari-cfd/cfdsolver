/* ============================================================
   account.js: accounts, cloud-saved projects (PRODUCT-PLAN.md Phase 2) and courses (Phase 4).

   The ONLY file that talks to Supabase. It loads the Supabase JS client
   from unpkg at one exact, integrity-checked version, and only when
   accounts are enabled in config.js. With accounts off, the backend down,
   or the page opened over file://, nothing is loaded and every page works
   as the plain static lab (PRODUCT-PLAN.md §2).

   Browser global: EulerAccount (a distinctive name; CLAUDE.md §8.12).
     isEnabled()                       accounts configured and usable here
     ready()                           -> Promise<client>; loads the library once
     user(), onChange(cb)              current user / subscribe to sign-in changes
     accessToken()                     the user's token, for assistant.js only
     sendMagicLink(email, { ageConfirmed, next })
     signOut()
     profile(), updateProfile(fields)  display_name, role, training_opt_in
     listProjects(), getProject(id), saveProject(caseObj, name, id?),
     renameProject(id, name), deleteProject(id)
     courses: listCourses, createCourse, updateCourse, deleteCourse, joinCode, resetJoinCode,
              courseForCode, joinCourse, getCourse, removeStudent
     assignments: createAssignment, updateAssignment, deleteAssignment, getAssignment, submitAnswer
     exportData()                      -> everything the account holds, for "export my data"
     deleteAccount()                   deletes the user; the database cascades the rest

   Pure helpers (also exported for Node; test.js checks them):
     projectRowFromCase(caseObj, name) validated row for the projects table
     caseFromProjectRow(row)           the case, validated again before the lab uses it
     safeNext(next)                    same-site relative path to return to after sign-in

   Load order in the lab: after case.js (normalizeCase). The account pages
   load only config.js and this file.
   ============================================================ */
(function (root) {
  "use strict";

  const SUPABASE_JS = {
    src: "https://unpkg.com/@supabase/supabase-js@2.120.0/dist/umd/supabase.js",
    integrity: "sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV",
  };
  const NAME_MAX = 200;                    // matches the projects.name check in the migration
  const CASE_MAX_CHARS = 200000;           // matches the case_json size check
  const WORKSPACES = ["shocktube", "nozzle", "facility"];   // the kinds case.js can save and load
  const DEFAULT_NEXT = "projects.html";

  // ---------- pure helpers ----------
  function _normalize(c) {
    const n = root.normalizeCase || (typeof require === "function" ? require("./case").normalizeCase : null);
    if (!n) throw new Error("case.js must be loaded before saving or opening projects.");
    return n(c);
  }

  function projectRowFromCase(caseObj, name) {
    if (!caseObj || typeof caseObj !== "object" || Array.isArray(caseObj)) throw new Error("Nothing to save: the case is empty.");
    const c = _normalize(caseObj);
    if (!WORKSPACES.includes(c.kind)) throw new Error("Only shock-tube, nozzle and facility cases can be saved.");
    const title = String(name == null ? (c.name || "") : name).trim() || c.kind;
    if (title.length > NAME_MAX) throw new Error("The project name is too long (" + NAME_MAX + " characters at most).");
    const text = JSON.stringify(caseObj);
    if (text.length > CASE_MAX_CHARS) throw new Error("This case is too large to save (" + text.length + " characters).");
    return { name: title, workspace: c.kind, case_json: JSON.parse(text) };
  }

  function caseFromProjectRow(row) {
    if (!row || typeof row !== "object" || !row.case_json || typeof row.case_json !== "object" || Array.isArray(row.case_json))
      throw new Error("This project has no case to open.");
    const c = _normalize(row.case_json);     // throws a readable message if the stored case is not valid
    if (row.workspace && row.workspace !== c.kind) throw new Error("This project's workspace does not match its case.");
    return c;
  }

  // Only a relative path on this site, e.g. "lab.html#nozzle". Never another origin or a scheme.
  function safeNext(next) {
    if (typeof next !== "string" || !next) return DEFAULT_NEXT;
    if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]*\.html(\?[A-Za-z0-9=&._%-]*)?(#[A-Za-z0-9_-]*)?$/.test(next)) return DEFAULT_NEXT;
    if (next.includes("..") || next.includes("//")) return DEFAULT_NEXT;
    return next;
  }

  const api = { projectRowFromCase, caseFromProjectRow, safeNext, WORKSPACES };

  if (typeof module !== "undefined" && module.exports) { module.exports = api; }
  if (typeof document === "undefined") { return; }

  // ---------- browser side ----------
  const cfg = root.EULERLAB_CONFIG || {};
  let clientPromise = null, currentUser = null;
  const listeners = new Set();

  function isEnabled() {
    return !!(cfg.ACCOUNTS_ENABLED && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) && location.protocol !== "file:";
  }

  function _loadLibrary() {
    return new Promise((resolve, reject) => {
      if (root.supabase && root.supabase.createClient) return resolve(root.supabase);
      const s = document.createElement("script");
      s.src = SUPABASE_JS.src; s.integrity = SUPABASE_JS.integrity; s.crossOrigin = "anonymous";
      s.onload = () => root.supabase && root.supabase.createClient ? resolve(root.supabase) : reject(new Error("The sign-in library did not load."));
      s.onerror = () => reject(new Error("Couldn’t load the sign-in library. Check your connection; the lab still works without an account."));
      document.head.appendChild(s);
    });
  }

  function ready() {
    if (!isEnabled()) return Promise.reject(new Error("Accounts aren’t available on this site yet."));
    if (!clientPromise) {
      clientPromise = _loadLibrary().then(lib => {
        const client = lib.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        });
        client.auth.onAuthStateChange((_event, session) => {
          currentUser = session ? session.user : null;
          listeners.forEach(cb => { try { cb(currentUser); } catch (e) { /* a listener's bug must not break sign-in */ } });
        });
        return client.auth.getSession().then(({ data }) => { currentUser = data.session ? data.session.user : null; return client; });
      });
      clientPromise.catch(() => { clientPromise = null; });   // allow a retry after a network failure
    }
    return clientPromise;
  }

  // Supabase answers { data, error }; turn errors into exceptions with readable text.
  function _unwrap(res) {
    if (res.error) throw new Error(res.error.message || "The server refused the request.");
    return res.data;
  }
  async function _signedIn() {
    const c = await ready();
    if (!currentUser) throw new Error("Please sign in first.");
    return c;
  }

  // The signed-in user's token, for assistant.js. supabase-js refreshes it when it is about to expire.
  async function accessToken() {
    const c = await ready();
    const { session } = _unwrap(await c.auth.getSession());
    if (!session) throw new Error("Please sign in first.");
    return session.access_token;
  }

  function user() { return currentUser; }
  function onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }

  async function sendMagicLink(email, opts) {
    const o = opts || {};
    const addr = String(email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) throw new Error("Enter a valid email address.");
    if (!o.ageConfirmed) throw new Error("Please confirm that you are 18 or older.");
    const c = await ready();
    const back = new URL("login.html?next=" + encodeURIComponent(safeNext(o.next)), location.href).href;
    _unwrap(await c.auth.signInWithOtp({ email: addr, options: { emailRedirectTo: back, data: { age_confirmed: true } } }));
  }

  async function signOut() { const c = await ready(); _unwrap(await c.auth.signOut()); }

  async function profile() {
    const c = await _signedIn();
    return _unwrap(await c.from("profiles").select("display_name, role, training_opt_in, age_confirmed, plan, created_at").eq("id", currentUser.id).single());
  }
  async function updateProfile(fields) {
    const c = await _signedIn(), f = fields || {}, patch = {};
    if ("display_name" in f) patch.display_name = String(f.display_name || "").trim().slice(0, 80) || null;
    if ("role" in f) patch.role = f.role || null;
    if ("training_opt_in" in f) patch.training_opt_in = !!f.training_opt_in;
    _unwrap(await c.from("profiles").update(patch).eq("id", currentUser.id));
  }

  async function listProjects() {
    const c = await _signedIn();
    return _unwrap(await c.from("projects").select("id, name, workspace, created_at, updated_at").order("updated_at", { ascending: false }));
  }
  async function getProject(id) {
    const c = await _signedIn();
    const row = _unwrap(await c.from("projects").select("id, name, workspace, case_json, updated_at").eq("id", id).maybeSingle());
    if (!row) throw new Error("This project doesn’t exist, or it isn’t yours.");   // RLS hides other users' rows
    return row;
  }
  async function saveProject(caseObj, name, id) {
    const c = await _signedIn(), row = projectRowFromCase(caseObj, name);
    const q = id ? c.from("projects").update(row).eq("id", id) : c.from("projects").insert(row);
    return _unwrap(await q.select("id, name, workspace, updated_at").single());
  }
  async function renameProject(id, name) {
    const c = await _signedIn(), title = String(name || "").trim();
    if (!title || title.length > NAME_MAX) throw new Error("A project name needs 1 to " + NAME_MAX + " characters.");
    _unwrap(await c.from("projects").update({ name: title }).eq("id", id));
  }
  async function deleteProject(id) {
    const c = await _signedIn();
    _unwrap(await c.from("projects").delete().eq("id", id));
  }

  // ---------- courses (PRODUCT-PLAN.md Phase 4). The database enforces who may do what. ----------
  const NOT_FOUND = "This doesn’t exist, or you don’t have access to it.";
  const _checkId = id => { if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id || "")) throw new Error(NOT_FOUND); };
  async function _rpc(fn, args) { const c = await _signedIn(); return _unwrap(await c.rpc(fn, args)); }

  // Every course the user teaches or has joined; `teaches` tells which.
  async function listCourses() {
    const c = await _signedIn();
    return _unwrap(await c.from("courses").select("id, owner, name, join_open, created_at").order("created_at", { ascending: false }))
      .map(x => Object.assign(x, { teaches: x.owner === currentUser.id }));
  }
  async function createCourse(name) {
    const c = await _signedIn(), title = String(name || "").trim();
    if (!title || title.length > NAME_MAX) throw new Error("A course name needs 1 to " + NAME_MAX + " characters.");
    return _unwrap(await c.from("courses").insert({ name: title }).select("id, name").single());
  }
  async function updateCourse(id, fields) {                       // name, join_open
    const c = await _signedIn();
    _unwrap(await c.from("courses").update(fields).eq("id", id));
  }
  async function deleteCourse(id) { const c = await _signedIn(); _unwrap(await c.from("courses").delete().eq("id", id)); }
  const joinCode = id => _rpc("course_join_code", { p_course: id });
  const resetJoinCode = id => _rpc("reset_join_code", { p_course: id });
  const courseForCode = code => _rpc("course_for_code", { p_code: code });          // null: wrong or closed
  const joinCourse = (code, name) => _rpc("join_course", { p_code: code, p_name: name });

  // The course with its assignments. An instructor also gets the roster and everyone's results; a student only their own.
  async function getCourse(id) {
    _checkId(id);
    const c = await _signedIn();
    const course = _unwrap(await c.from("courses").select("id, owner, name, join_open").eq("id", id).maybeSingle());
    if (!course) throw new Error(NOT_FOUND);
    const [assignments, members, submissions] = (await Promise.all([
      c.from("assignments").select("id, title, workspace, questions, max_attempts, due_at, created_at").eq("course_id", id).order("created_at"),
      c.from("course_members").select("student, display_name, joined_at").eq("course_id", id).order("display_name"),
      c.from("submissions").select("assignment_id, student, results, correct_count, updated_at").eq("course_id", id),
    ])).map(_unwrap);
    return Object.assign(course, { teaches: course.owner === currentUser.id, assignments, members, submissions });
  }
  async function removeStudent(courseId, student) {
    const c = await _signedIn();
    _unwrap(await c.from("course_members").delete().eq("course_id", courseId).eq("student", student));
  }

  // a: { title, instructions, case, questions, answers, maxAttempts, dueAt }; questions and answers from EulerTeach.splitAssignment.
  async function createAssignment(courseId, a) {
    const row = projectRowFromCase(a.case, a.title);             // validates the case, and its size
    return _rpc("create_assignment", { p_course: courseId, p_title: row.name, p_instructions: a.instructions || "", p_workspace: row.workspace,
      p_case: row.case_json, p_questions: a.questions, p_answers: a.answers, p_max_attempts: a.maxAttempts, p_due_at: a.dueAt || null });
  }
  async function updateAssignment(id, fields) {                   // title, instructions, due_at
    const c = await _signedIn();
    _unwrap(await c.from("assignments").update(fields).eq("id", id));
  }
  async function deleteAssignment(id) { const c = await _signedIn(); _unwrap(await c.from("assignments").delete().eq("id", id)); }
  // An assignment with the caller's own results; `teaches` and the answers too for the instructor.
  async function getAssignment(id) {
    _checkId(id);
    const c = await _signedIn();
    const a = _unwrap(await c.from("assignments").select("id, course_id, title, instructions, workspace, case_json, questions, max_attempts, due_at, courses(name, owner)").eq("id", id).maybeSingle());
    if (!a) throw new Error(NOT_FOUND);
    const teaches = a.courses.owner === currentUser.id;
    const [sub, key] = (await Promise.all([
      c.from("submissions").select("results").eq("assignment_id", id).eq("student", currentUser.id).maybeSingle(),
      teaches ? c.from("answer_keys").select("answers").eq("assignment_id", id).maybeSingle() : { data: null },
    ])).map(_unwrap);
    return Object.assign(a, { teaches, results: sub ? sub.results : {}, answers: key ? key.answers : null });
  }
  const submitAnswer = (assignmentId, questionId, answer) => _rpc("submit_answer", { p_assignment: assignmentId, p_question: questionId, p_answer: answer });

  async function exportData() {
    const c = await _signedIn();
    const prof = await profile();
    const projects = _unwrap(await c.from("projects").select("id, name, workspace, case_json, created_at, updated_at").order("created_at"));
    const ai_usage = _unwrap(await c.from("ai_usage").select("day, count").order("day"));   // counts only: questions are never stored
    // Courses: what the user created, and their own work as a student. Their students' data is not theirs to export here.
    const [courses, assignments, answer_keys, memberships, submissions] = (await Promise.all([
      c.from("courses").select("id, name, join_open, created_at").eq("owner", currentUser.id),
      c.from("assignments").select("id, course_id, title, instructions, case_json, questions, max_attempts, due_at, created_at, courses!inner(owner)").eq("courses.owner", currentUser.id),
      c.from("answer_keys").select("assignment_id, answers"),
      c.from("course_members").select("course_id, display_name, joined_at, courses(name)").eq("student", currentUser.id),
      c.from("submissions").select("assignment_id, course_id, results, correct_count, updated_at").eq("student", currentUser.id),
    ])).map(_unwrap);
    return { exported_at: new Date().toISOString(), email: currentUser.email, profile: prof, projects, ai_usage,
             teaching: { courses, assignments: assignments.map(({ courses: _c, ...a }) => a), answer_keys }, learning: { memberships, submissions } };
  }
  async function deleteAccount() {
    const c = await _signedIn();
    _unwrap(await c.rpc("delete_my_account"));
    await c.auth.signOut({ scope: "local" });   // the session no longer exists on the server
  }

  root.EulerAccount = Object.assign({ isEnabled, ready, user, accessToken, onChange, sendMagicLink, signOut, profile, updateProfile,
                                      listProjects, getProject, saveProject, renameProject, deleteProject,
                                      listCourses, createCourse, updateCourse, deleteCourse, joinCode, resetJoinCode, courseForCode, joinCourse,
                                      getCourse, removeStudent, createAssignment, updateAssignment, deleteAssignment, getAssignment, submitAnswer,
                                      exportData, deleteAccount }, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
