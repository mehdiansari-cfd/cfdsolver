/* ============================================================
   supabase/tests/courses.js: courses, assignments and grading, against a LOCAL stack.

     npx supabase@3.6.0 start
     node supabase/tests/courses.js

   Four throwaway users: instructor I, another instructor J, students A and B.
   Checks that only the owner manages a course, students join by code only and
   see neither the answers nor each other, scores come from submit_answer alone,
   and deleting an account removes what was theirs. Refuses to run against
   anything but localhost. Node built-ins only.
   ============================================================ */
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");

const CLI = ["-y", "supabase@3.6.0"];

function localStatus() {
  const out = execFileSync("npx", CLI.concat(["status", "-o", "json"]),
                           { cwd: path.join(__dirname, "..", ".."), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const j = JSON.parse(out.slice(out.indexOf("{")));
  const url = j.API_URL, anon = j.ANON_KEY || j.PUBLISHABLE_KEY, service = j.SERVICE_ROLE_KEY || j.SECRET_KEY;
  if (!url || !anon || !service) throw new Error("Could not read the local URL and keys from `supabase status`.");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error("Refusing to run against a non-local URL: " + url);
  return { url, anon, service };
}

const S = localStatus();
let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  (" + detail + ")" : "")); }
}

async function api(method, route, { token, key = S.anon, body, prefer } = {}) {
  const headers = { apikey: key, Authorization: "Bearer " + (token || key), "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(S.url + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { status: res.status, data };
}
const admin = (method, route, body) => api(method, route, { key: S.service, body });
const rows = r => (Array.isArray(r.data) ? r.data : []);

async function makeUser(tag, ageConfirmed) {
  const email = "course-" + tag + "-" + Date.now() + "@example.test", password = "local-only-" + Math.random().toString(36).slice(2);
  const meta = ageConfirmed ? { age_confirmed: true } : {};
  const c = await admin("POST", "/auth/v1/admin/users", { email, password, email_confirm: true, user_metadata: meta });
  if (c.status >= 300) throw new Error("create user: " + JSON.stringify(c.data));
  const t = await api("POST", "/auth/v1/token?grant_type=password", { body: { email, password } });
  if (!t.data || !t.data.access_token) throw new Error("sign in: " + JSON.stringify(t.data));
  return { id: c.data.id, token: t.data.access_token };
}

const T = require("../../teaching");

const rpc = (fn, u, body) => api("POST", "/rest/v1/rpc/" + fn, { token: u && u.token, body });
const get = (route, u) => api("GET", "/rest/v1/" + route, { token: u && u.token });
const REP = "return=representation";

(async function main() {
  console.log("Courses and assignments (local Supabase at " + S.url + "):");
  const [I, J, A, B] = await Promise.all(["i", "j", "a", "b"].map(t => makeUser(t, true)));
  try {
    // Courses
    const mk = await api("POST", "/rest/v1/courses?select=id,name,owner", { token: I.token, prefer: REP, body: { name: "Gas dynamics" } });
    const c = rows(mk)[0];
    check("a user can create a course, owned by them", mk.status === 201 && c && c.owner === I.id, JSON.stringify(mk.data));
    const asJ = await api("POST", "/rest/v1/courses?select=id", { token: J.token, prefer: REP, body: { name: "x", owner: I.id } });
    check("nobody can create a course as someone else", asJ.status >= 400, "status " + asJ.status);
    const code = (await rpc("course_join_code", I, { p_course: c.id })).data;
    const codeJ = (await rpc("course_join_code", J, { p_course: c.id })).data, direct = await get("courses?select=join_code", I);
    check("only the owner gets the join code, and never through the table", /^[0-9a-f]{12}$/.test(code) && codeJ === null && direct.status >= 400, code + " / " + codeJ + " / " + direct.status);

    // Assignments
    const m = T.moduleById("sod"), split = T.splitAssignment(m.case, m.questions);
    const spec = o => Object.assign({ p_course: c.id, p_title: m.title, p_instructions: m.instructions, p_workspace: "shocktube", p_case: m.case,
                                      p_questions: split.questions, p_answers: split.answers, p_max_attempts: 3, p_due_at: null }, o);
    const made = await rpc("create_assignment", I, spec()), aid = made.data;
    check("the instructor can publish an assignment", made.status === 200 && typeof aid === "string", JSON.stringify(made.data));
    const leak = split.questions.map((q, i) => (i ? q : Object.assign({ metric: "pStar" }, q)));
    const badA = await Promise.all([
      rpc("create_assignment", J, spec()), rpc("create_assignment", null, spec()),
      rpc("create_assignment", I, spec({ p_questions: leak })), rpc("create_assignment", I, spec({ p_answers: {} })), rpc("create_assignment", I, spec({ p_questions: [] })),
      rpc("create_assignment", I, spec({ p_questions: split.questions.slice(1) })), rpc("create_assignment", I, spec({ p_questions: split.questions.concat(split.questions[0]) })),
      rpc("create_assignment", I, spec({ p_answers: Object.assign({}, split.answers, { "p-star": { value: 1, tol: 5 } }) })),
      rpc("create_assignment", I, spec({ p_answers: Object.assign({}, split.answers, { contact: { choice: "nope" } }) })),
      rpc("create_assignment", I, spec({ p_workspace: "2d" })), rpc("create_assignment", I, spec({ p_max_attempts: 0 })),
      api("POST", "/rest/v1/assignments", { token: I.token, body: { course_id: c.id, title: "x", workspace: "nozzle", case_json: {}, questions: [] } }),
    ]);
    check("others can't publish, and malformed or answer-leaking assignments are refused", badA.every(r => r.status >= 400), badA.map(r => r.status).join(","));

    // Before joining
    const before = await Promise.all(["courses?select=id", "assignments?select=id", "course_members?select=student", "answer_keys?select=answers"].map(r => get(r, A)));
    check("a student who hasn't joined sees nothing", before.every(r => rows(r).length === 0));
    const early = await rpc("submit_answer", A, { p_assignment: aid, p_question: "p-star", p_answer: 0.303 });
    check("and can't answer", early.status >= 400, "status " + early.status);
    const anon = await Promise.all([get("courses?select=id"), get("assignments?select=id"), get("answer_keys?select=answers"), get("submissions?select=results"),
                                    rpc("course_for_code", null, { p_code: code }), rpc("join_course", null, { p_code: code, p_name: "x" }), rpc("submit_answer", null, { p_assignment: aid, p_question: "p-star", p_answer: 1 })]);
    check("the anonymous role reaches nothing", anon.every(r => r.status >= 400), anon.map(r => r.status).join(","));

    // Joining
    const look = (await rpc("course_for_code", A, { p_code: code })).data, wrong = await rpc("join_course", A, { p_code: "000000000000", p_name: "Ada" });
    check("the code shows the course name; a wrong code is refused", look && look.name === "Gas dynamics" && !look.joined && wrong.status >= 400);
    const sneak = await api("POST", "/rest/v1/course_members", { token: A.token, body: { course_id: c.id, student: A.id, display_name: "x" } });
    check("joining works only through the code", sneak.status >= 400, "status " + sneak.status);
    const j = await Promise.all([rpc("join_course", A, { p_code: code, p_name: " Ada " }), rpc("join_course", B, { p_code: code, p_name: "Bo" })]);
    const again = await rpc("join_course", A, { p_code: code, p_name: "Other" }), own = await rpc("join_course", I, { p_code: code, p_name: "I" });
    check("students join; joining twice is harmless; the owner can't join", j.every(r => r.data === c.id) && again.data === c.id && own.status >= 400);
    const roster = rows(await get("course_members?select=display_name&order=display_name", I)), rosterA = rows(await get("course_members?select=display_name", A));
    check("the instructor sees the roster; a student sees only themself", roster.map(r => r.display_name).join() === "Ada,Bo" && rosterA.length === 1, JSON.stringify([roster, rosterA]));
    const prof = rows(await get("profiles?select=id", I)), proj = rows(await get("projects?select=id", I));
    check("the instructor can't read students' profiles or projects", prof.length === 1 && prof[0].id === I.id && proj.length === 0);

    // Students and the answers
    const seen = rows(await get("assignments?select=questions,case_json,max_attempts", A))[0], keys = rows(await get("answer_keys?select=answers", A)), keysI = rows(await get("answer_keys?select=answers", I));
    check("a student sees the questions but not the answers; the instructor sees both", seen && seen.questions.length === 5 && keys.length === 0 && keysI.length === 1 && !/0\.30313|metric|"choice":"rho"/.test(JSON.stringify(seen.questions)));

    // Grading
    const ans = (u, q, v) => rpc("submit_answer", u, { p_assignment: aid, p_question: q, p_answer: v });
    const w1 = await ans(A, "p-star", 0.5), r1 = await ans(A, "p-star", 0.305), r2 = await ans(A, "p-star", 0.9);
    check("answers are graded within the tolerance, and a right one is final", w1.data.correct === false && w1.data.attempts === 1 && r1.data.correct === true && r1.data.attempts === 2 && r2.data.correct === true && r2.data.given === 0.305, JSON.stringify([w1.data, r1.data, r2.data]));
    const ch = await ans(A, "contact", "rho");
    check("choices are graded", ch.data.correct === true);
    let same = true;
    for (const q of split.questions.filter(x => x.type === "number")) for (const f of [0.9795, 0.9805, 1.0195, 1.0205]) {      // the database and teaching.js agree
      const k = split.answers[q.id], u = f < 1 ? A : B;
      const r = await ans(u, q.id, k.value * f);
      if (r.status === 200 && r.data.given === k.value * f) same = same && r.data.correct === T.checkAnswer(k, k.value * f);
    }
    check("the database grades like teaching.js", same);
    const junk = await Promise.all([ans(B, "stronger", "4.35"), ans(B, "stronger", null), ans(B, "stronger", [1]), ans(B, "contact", 3), ans(B, "nope", 1), ans(B, "constructor", 1)]);
    const cnt = rows(await get("submissions?select=results", B))[0].results;
    check("malformed answers are refused and use no attempt", junk.every(r => r.status >= 400) && !cnt.contact, junk.map(r => r.status).join(","));
    const burst = await Promise.all(Array.from({ length: 8 }, () => ans(B, "contact", "p")));
    const after = rows(await get("submissions?select=results", B))[0].results.contact;
    check("8 answers at once can't exceed 3 attempts", burst.filter(r => r.status === 200).length === 3 && after.attempts === 3 && !after.correct, burst.map(r => r.status).join(","));

    // Nobody writes a score directly
    const up = await Promise.all([
      api("PATCH", "/rest/v1/submissions?student=eq." + B.id, { token: B.token, prefer: REP, body: { correct_count: 5 } }),
      api("POST", "/rest/v1/submissions", { token: B.token, body: { assignment_id: aid, course_id: c.id, student: B.id, correct_count: 5 } }),
      api("DELETE", "/rest/v1/submissions?student=eq." + B.id, { token: B.token, prefer: REP }),
      api("PATCH", "/rest/v1/answer_keys?assignment_id=eq." + aid, { token: I.token, body: { answers: {} } }),
      api("PATCH", "/rest/v1/assignments?id=eq." + aid, { token: I.token, body: { questions: [] } }),
    ]);
    check("nobody can write scores, answers or published questions", up.every(r => r.status >= 400), up.map(r => r.status).join(","));
    const dm = await api("DELETE", "/rest/v1/course_members?student=eq." + B.id, { token: B.token, prefer: REP });
    const sm = await api("PATCH", "/rest/v1/assignments?id=eq." + aid, { token: A.token, prefer: REP, body: { title: "x" } });
    const sd = await api("DELETE", "/rest/v1/courses?id=eq." + c.id, { token: A.token, prefer: REP });
    check("a student can't reset attempts by leaving, nor change the course", rows(dm).length === 0 && rows(sm).length === 0 && rows(sd).length === 0);
    const subsA = rows(await get("submissions?select=student", A)), subsI = rows(await get("submissions?select=student,correct_count", I)), subsJ = rows(await get("submissions?select=student", J));
    check("scores: the instructor sees all, a student their own, others none", subsA.length === 1 && subsI.length === 2 && subsJ.length === 0 && subsI.find(s => s.student === A.id).correct_count >= 2, JSON.stringify(subsI));

    // Due date, closing, new code
    await api("PATCH", "/rest/v1/assignments?id=eq." + aid, { token: I.token, body: { due_at: "2020-01-01T00:00:00Z" } });
    const late = await ans(A, "stronger", 4.357);
    check("no answers after the due date", late.status >= 400 && /due date/.test(JSON.stringify(late.data)));
    const reset = (await rpc("reset_join_code", I, { p_course: c.id })).data, resetJ = (await rpc("reset_join_code", J, { p_course: c.id })).data;
    const old = await rpc("join_course", J, { p_code: code, p_name: "J" });
    await api("PATCH", "/rest/v1/courses?id=eq." + c.id, { token: I.token, body: { join_open: false } });
    const closed = await rpc("join_course", J, { p_code: reset, p_name: "J" });
    check("a new code replaces the old one, and joining can be closed", reset !== code && resetJ === null && old.status >= 400 && closed.status >= 400);

    // Limits, removal, account deletion
    const many = []; for (let i = 0; i < 21; i++) many.push((await api("POST", "/rest/v1/courses", { token: J.token, body: { name: "c" + i } })).status);
    check("at most 20 courses per account", many.slice(0, 20).every(s => s === 201) && many[20] >= 400, many.join(","));
    await api("DELETE", "/rest/v1/course_members?course_id=eq." + c.id + "&student=eq." + B.id, { token: I.token });
    check("removing a student removes their answers", rows(await get("submissions?select=student", I)).length === 1);
    await rpc("delete_my_account", A, {});
    check("a deleted student disappears from the course", rows(await get("course_members?select=student", I)).length === 0 && rows(await get("submissions?select=student", I)).length === 0);
    await rpc("delete_my_account", I, {});
    const gone = await Promise.all(["courses?select=id&id=eq." + c.id, "assignments?select=id&id=eq." + aid, "answer_keys?select=assignment_id&assignment_id=eq." + aid].map(r => admin("GET", "/rest/v1/" + r)));
    check("a deleted instructor's courses, assignments and answers are gone", gone.every(r => r.status === 200 && rows(r).length === 0), gone.map(r => r.status).join(","));
  } finally {
    await Promise.all([I, J, A, B].map(u => admin("DELETE", "/auth/v1/admin/users/" + u.id)));
  }
  console.log(failed ? failed + " of " + (passed + failed) + " course checks FAILED." : "All " + passed + " course checks passed.");
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
