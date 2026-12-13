/* ============================================================
   supabase/tests/rls.js: Row Level Security check against a LOCAL stack.

     npx supabase@3.6.0 start            # once; needs Docker
     node supabase/tests/rls.js          # reads the local URL and keys from `supabase status`

   It creates two throwaway users, A and B, and checks that:
     - sign-up creates a profile, with the 18+ flag from the sign-up metadata;
     - B cannot read, change or delete A's projects, nor insert one as A;
     - nobody can change a project's owner, or their own plan / age flag;
     - the anonymous role reads nothing and cannot call delete_my_account;
     - users cannot write ai_usage;
     - malformed projects (non-object case, unknown workspace, empty name) are refused;
     - delete_my_account removes the caller and, by cascade, all their rows.
   It refuses to run against anything but localhost, so it can never touch the
   hosted project. Separate from test.js, which must run without Docker.
   Node built-ins only (fetch, child_process).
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
  const email = "rls-" + tag + "-" + Date.now() + "@example.test", password = "local-only-" + Math.random().toString(36).slice(2);
  const meta = ageConfirmed ? { age_confirmed: true } : {};
  const c = await admin("POST", "/auth/v1/admin/users", { email, password, email_confirm: true, user_metadata: meta });
  if (c.status >= 300) throw new Error("create user: " + JSON.stringify(c.data));
  const t = await api("POST", "/auth/v1/token?grant_type=password", { body: { email, password } });
  if (!t.data || !t.data.access_token) throw new Error("sign in: " + JSON.stringify(t.data));
  return { id: c.data.id, token: t.data.access_token };
}

const CASE = { kind: "shocktube", name: "sod", gamma: 1.4,
               left: { rho: 1, u: 0, p: 1 }, right: { rho: 0.125, u: 0, p: 0.1 }, diaphragm: 0.5, L: 1, tEnd: 0.2 };

(async function main() {
  console.log("Row Level Security (local Supabase at " + S.url + "):");
  const A = await makeUser("a", true), B = await makeUser("b", false);
  try {
    // Profiles from the sign-up trigger
    const pa = await api("GET", "/rest/v1/profiles?select=*", { token: A.token });
    check("sign-up creates exactly one profile, readable by its owner", rows(pa).length === 1 && rows(pa)[0].id === A.id, JSON.stringify(pa.data));
    check("the 18+ flag comes from the sign-up metadata", rows(pa)[0] && rows(pa)[0].age_confirmed === true);
    const pb = await api("GET", "/rest/v1/profiles?select=age_confirmed,training_opt_in,plan", { token: B.token });
    check("defaults: not 18+-confirmed without the flag, training opt-in off, free plan",
          rows(pb).length === 1 && rows(pb)[0].age_confirmed === false && rows(pb)[0].training_opt_in === false && rows(pb)[0].plan === "free");

    // A saves a project
    const ins = await api("POST", "/rest/v1/projects", { token: A.token, prefer: "return=representation",
                                                         body: { name: "Sod", workspace: "shocktube", case_json: CASE } });
    const proj = rows(ins)[0];
    check("a user can save a project, owned by them", ins.status === 201 && proj && proj.owner === A.id, JSON.stringify(ins.data));
    const pid = proj && proj.id;

    // B against A's project
    check("another user cannot read it", rows(await api("GET", "/rest/v1/projects?select=id", { token: B.token })).length === 0);
    const bUp = await api("PATCH", "/rest/v1/projects?id=eq." + pid, { token: B.token, prefer: "return=representation", body: { name: "hijacked" } });
    const bDel = await api("DELETE", "/rest/v1/projects?id=eq." + pid, { token: B.token, prefer: "return=representation" });
    const still = rows(await api("GET", "/rest/v1/projects?select=name&id=eq." + pid, { token: A.token }));
    check("another user cannot change or delete it", rows(bUp).length === 0 && rows(bDel).length === 0 && still.length === 1 && still[0].name === "Sod");
    const bAsA = await api("POST", "/rest/v1/projects", { token: B.token, body: { owner: A.id, name: "x", workspace: "nozzle", case_json: CASE } });
    check("a user cannot insert a project as someone else", bAsA.status >= 400, "status " + bAsA.status);

    // Columns users must not change
    const own = await api("PATCH", "/rest/v1/projects?id=eq." + pid, { token: A.token, body: { owner: B.id } });
    check("the owner cannot hand a project to another user", own.status >= 400, "status " + own.status);
    const plan = await api("PATCH", "/rest/v1/profiles?id=eq." + A.id, { token: A.token, body: { plan: "pro" } });
    const age = await api("PATCH", "/rest/v1/profiles?id=eq." + B.id, { token: B.token, body: { age_confirmed: true } });
    check("users cannot change their own plan or 18+ flag", plan.status >= 400 && age.status >= 400, plan.status + " / " + age.status);
    const name = await api("PATCH", "/rest/v1/profiles?id=eq." + A.id, { token: A.token, prefer: "return=representation",
                                                                         body: { display_name: "Ada", role: "researcher", training_opt_in: true } });
    check("users can change their name, role and training opt-in", rows(name).length === 1 && rows(name)[0].display_name === "Ada");
    const other = await api("PATCH", "/rest/v1/profiles?id=eq." + B.id, { token: A.token, prefer: "return=representation", body: { display_name: "x" } });
    check("users cannot change someone else's profile", rows(other).length === 0);

    // Anonymous role
    const anonP = await api("GET", "/rest/v1/projects?select=id");
    const anonF = await api("GET", "/rest/v1/profiles?select=id");
    check("the anonymous role reads no projects or profiles", rows(anonP).length === 0 && rows(anonF).length === 0, anonP.status + " / " + anonF.status);
    const anonDel = await api("POST", "/rest/v1/rpc/delete_my_account", { body: {} });
    check("the anonymous role cannot call delete_my_account", anonDel.status >= 400, "status " + anonDel.status);

    // ai_usage is server-written
    const ai = await api("POST", "/rest/v1/ai_usage", { token: A.token, body: { user_id: A.id, count: 0 } });
    check("users cannot write their AI usage counter", ai.status >= 400, "status " + ai.status);

    // Malformed projects
    const bad = await Promise.all([
      { name: "x", workspace: "shocktube", case_json: [1, 2] },
      { name: "x", workspace: "3d", case_json: CASE },
      { name: "", workspace: "shocktube", case_json: CASE },
    ].map(body => api("POST", "/rest/v1/projects", { token: A.token, body })));
    check("malformed projects are refused (array case, unknown workspace, empty name)", bad.every(r => r.status >= 400), bad.map(r => r.status).join(","));

    // Account deletion cascades
    const del = await api("POST", "/rest/v1/rpc/delete_my_account", { token: A.token, body: {} });
    const leftP = rows(await admin("GET", "/rest/v1/projects?select=id&owner=eq." + A.id));
    const leftF = rows(await admin("GET", "/rest/v1/profiles?select=id&id=eq." + A.id));
    const user = await admin("GET", "/auth/v1/admin/users/" + A.id);
    check("delete_my_account removes the user, their profile and their projects",
          del.status < 300 && leftP.length === 0 && leftF.length === 0 && user.status === 404, del.status + " / user " + user.status);
    const bAfter = rows(await admin("GET", "/rest/v1/profiles?select=id&id=eq." + B.id));
    check("and leaves other users alone", bAfter.length === 1);
  } finally {
    await admin("DELETE", "/auth/v1/admin/users/" + A.id);
    await admin("DELETE", "/auth/v1/admin/users/" + B.id);
  }
  console.log(failed ? failed + " of " + (passed + failed) + " RLS checks FAILED." : "All " + passed + " RLS checks passed.");
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
