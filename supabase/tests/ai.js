/* ============================================================
   supabase/tests/ai.js: checks the ai-assist Edge Function against a LOCAL stack.

     npx supabase@3.6.0 start            # once; needs Docker
     npx supabase@3.6.0 migration up     # if the stack is older than the newest migration
     node supabase/tests/ai.js

   It runs fake-gemini.js in a container on the stack's own Docker network (with the
   Studio image, which is already there and has Node) and serves the function with
   GEMINI_BASE_URL pointing at it. No Google key is needed, nothing leaves the
   machine, and a host firewall doesn't get in the way. It checks sign-in, the 18+ rule, request validation, the daily
   limit under parallel requests, refunds when Gemini fails, and that users can't
   touch their own counter. Refuses any non-local URL. Node built-ins only.
   ============================================================ */
"use strict";
const { execFileSync, spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const CLI = ["-y", "supabase@3.6.0"];
const LIMIT = 20;                                  // the function's default; not set in the env below
const PRO_LIMIT = 25;                              // set in the env below
const FAKE_KEY = "fake-key-for-local-tests";

const status = JSON.parse((t => t.slice(t.indexOf("{")))(
  execFileSync("npx", CLI.concat(["status", "-o", "json"]), { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })));
const S = { url: status.API_URL, anon: status.ANON_KEY, service: status.SERVICE_ROLE_KEY };
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(S.url || "")) throw new Error("Refusing to run against a non-local URL: " + S.url);

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  (" + detail + ")" : "")); }
}

async function api(method, route, { token, key = S.anon, body } = {}) {
  const res = await fetch(S.url + route, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    headers: { apikey: key, Authorization: "Bearer " + (token || key), "Content-Type": "application/json", Prefer: "return=representation" } });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { status: res.status, data };
}
const admin = (method, route, body) => api(method, route, { key: S.service, body });

async function makeUser(tag, age) {
  const email = "ai-" + tag + "-" + Date.now() + "@example.test", password = "local-only-" + Math.random().toString(36).slice(2);
  const c = await admin("POST", "/auth/v1/admin/users", { email, password, email_confirm: true, user_metadata: age ? { age_confirmed: true } : {} });
  const t = await api("POST", "/auth/v1/token?grant_type=password", { body: { email, password } });
  if (!t.data || !t.data.access_token) throw new Error("sign in: " + JSON.stringify(t.data));
  return { id: c.data.id, token: t.data.access_token };
}

// ---------- fake Gemini ----------
const FAKE = "eulerlab_fake_gemini", STUDIO = "supabase_studio_cfdsolver";
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function startFake() {
  try { docker("rm", "-f", FAKE); } catch (e) { /* none left over */ }
  const image = docker("inspect", STUDIO, "--format", "{{.Config.Image}}");
  const network = docker("inspect", STUDIO, "--format", "{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}").split(" ")[0];
  docker("run", "-d", "--rm", "--name", FAKE, "--network", network, "-v", path.join(__dirname, "fake-gemini.js") + ":/fake.js:ro",
         "--entrypoint", "node", image, "/fake.js");
}
const seen = () => docker("logs", FAKE).split("\n").filter(Boolean).map(l => JSON.parse(l));   // requests it received

const ASK = { mode: "explain", question: "What happened?", case_json: { kind: "shocktube", name: "sod" }, results_summary: { Ms: 1.66, regime: "shock + expansion" } };
const fn = "/functions/v1/ai-assist";

(async function main() {
  startFake();
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "eulerlab-ai-")), "test.env");
  fs.writeFileSync(envFile, "GEMINI_API_KEY=" + FAKE_KEY + "\nGEMINI_BASE_URL=http://" + FAKE + ":8080\nAI_DAILY_LIMIT_PRO=" + PRO_LIMIT + "\n");
  let log = "";
  const serve = spawn("npx", CLI.concat(["functions", "serve", "--env-file", envFile]), { cwd: ROOT, detached: true });
  serve.stdout.on("data", d => { log += d; }); serve.stderr.on("data", d => { log += d; });
  const users = [];
  try {
    // Ready once the function itself answers an anonymous call.
    const until = Date.now() + 90000;
    for (;;) {
      const r = await api("POST", fn, { body: ASK }).catch(() => ({ status: 0 }));
      if (r.status === 401 && r.data && r.data.error === "unauthorized" && /Serving functions/i.test(log)) break;
      if (Date.now() > until) throw new Error("The function did not start.\n" + log.slice(-2000));
      await new Promise(r2 => setTimeout(r2, 500));
    }
    console.log("ai-assist (local Supabase at " + S.url + ", fake Gemini):");
    const A = await makeUser("a", true), B = await makeUser("b", false);
    users.push(A, B);
    const ask = (u, body) => api("POST", fn, { token: u && u.token, body: body || ASK });
    const used = async u => { const r = await admin("GET", "/rest/v1/ai_usage?select=count&user_id=eq." + u.id); return r.data.length ? r.data[0].count : 0; };

    const anon = await ask(null), junk = await ask({ token: "not-a-token" });
    check("a signed-out call and a bad token are refused", anon.status === 401 && junk.status === 401, anon.status + " / " + junk.status);
    const kid = await ask(B);
    check("an account without the 18+ confirmation is refused", kid.status === 403 && kid.data.error === "age", JSON.stringify(kid.data));

    const bad = [
      "not json", [], { mode: "constructor", question: "x" },
      Object.assign({}, ASK, { question: "x".repeat(2001) }),
      Object.assign({}, ASK, { results_summary: { rho: Array(400).fill(1) } }),
      Object.assign({}, ASK, { results_summary: null }),
      Object.assign({}, ASK, { history: [{ role: "system", text: "x" }] }),
    ];
    const badRes = [];
    for (const b of bad) badRes.push((await ask(A, b)).status);
    check("bad requests are refused, raw field arrays included", badRes.every(s => s === 400), badRes.join(","));
    check("none of those reached Gemini or used the quota", seen().length === 0 && await used(A) === 0, seen().length + " calls, " + await used(A) + " used");

    const ok = await ask(A);
    check("a valid request is answered, without the model's thinking", ok.status === 200 && ok.data.text === "FAKE REPLY: a shock runs right.", JSON.stringify(ok.data));
    check("the reply gives the count and the limit", ok.data.used === 1 && ok.data.limit === LIMIT, JSON.stringify(ok.data));
    const g = seen()[0] || { body: {} };
    check("Gemini gets the server's key, the system prompt and the summary",
          g.key === FAKE_KEY && /inside Euler’s Lab/.test(JSON.stringify(g.body.systemInstruction)) && /1\.66/.test(JSON.stringify(g.body.contents)), g.url);

    const down = await ask(A, Object.assign({}, ASK, { question: "[down]" }));
    check("a Gemini failure isn't counted, and its details stay on the server",
          down.status === 502 && await used(A) === 1 && !/secret detail/.test(JSON.stringify(down.data)), JSON.stringify(down.data));
    const blocked = await ask(A, Object.assign({}, ASK, { question: "[blocked]" }));
    check("a blocked prompt gives a readable message", blocked.status === 422 && blocked.data.error === "blocked", JSON.stringify(blocked.data));

    const setup = await ask(A, { mode: "setup", question: "He into Ar at 5 kPa, T5 = 1500 K" }), tutor = await ask(A, { mode: "tutor", question: "What is Ms?" });
    const kase = setup.status === 200 ? require(path.join(ROOT, "assistant.js")).caseFromReply(setup.data.text) : {};
    check("setup returns a case the lab accepts, and tutor answers", !!kase.case && kase.case.kind === "facility" && tutor.status === 200, JSON.stringify(setup.data).slice(0, 200));

    // Two slots left, six requests at once.
    await admin("PATCH", "/rest/v1/ai_usage?user_id=eq." + A.id, { count: LIMIT - 2 });
    const burst = await Promise.all(Array.from({ length: 6 }, () => ask(A)));
    const n = s => burst.filter(r => r.status === s).length;
    check("six requests at once can't share the last two slots", n(200) === 2 && n(429) === 4 && await used(A) === LIMIT, burst.map(r => r.status).join(","));
    const over = await ask(A);
    check("request " + (LIMIT + 1) + " is refused with a clear message", over.status === 429 && /resets/.test(over.data.message), JSON.stringify(over.data));

    const tamper = [
      await api("PATCH", "/rest/v1/ai_usage?user_id=eq." + A.id, { token: A.token, body: { count: 0 } }),
      await api("DELETE", "/rest/v1/ai_usage?user_id=eq." + A.id, { token: A.token }),
      await api("POST", "/rest/v1/rpc/refund_ai_quota", { token: A.token, body: { p_user: A.id } }),
      await api("POST", "/rest/v1/rpc/take_ai_quota", { token: A.token, body: { p_user: A.id, p_limit: 999 } }),
      await api("POST", "/rest/v1/rpc/refund_ai_quota", { body: { p_user: A.id } }),
    ];
    check("users can't change their count or call the quota functions", tamper.every(r => r.status >= 400) && await used(A) === LIMIT, tamper.map(r => r.status).join(","));
    const promote = await api("PATCH", "/rest/v1/profiles?id=eq." + A.id, { token: A.token, body: { plan: "pro" } });
    const claim = await api("POST", "/rest/v1/rpc/take_ai_quota_by_plan", { token: A.token, body: { p_user: A.id, p_free: 999, p_pro: 999 } });
    check("users can't make themselves Pro or call the plan-aware quota", promote.status >= 400 && claim.status >= 400 && (await ask(A)).status === 429,
          promote.status + " / " + claim.status);
    await admin("PATCH", "/rest/v1/profiles?id=eq." + A.id, { plan: "pro" });
    const pro = await ask(A);
    check("a Pro account gets the Pro limit", pro.status === 200 && pro.data.used === LIMIT + 1 && pro.data.limit === PRO_LIMIT, JSON.stringify(pro.data));
    check("the log shows the failure's status, but no question, answer or key",
          /Gemini answered with status 503/.test(log) && !log.includes(ASK.question) && !log.includes("a shock runs right") && !log.includes(FAKE_KEY) && !log.includes("secret detail"));
  } finally {
    for (const u of users) await admin("DELETE", "/auth/v1/admin/users/" + u.id);
    try { process.kill(-serve.pid, "SIGINT"); } catch (e) { /* already gone */ }
    try { docker("rm", "-f", FAKE); } catch (e) { /* already gone */ }
    fs.rmSync(path.dirname(envFile), { recursive: true, force: true });
  }
  console.log(failed ? failed + " of " + (passed + failed) + " AI checks FAILED." : "All " + passed + " AI checks passed.");
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e.message || e); process.exitCode = 1; });
