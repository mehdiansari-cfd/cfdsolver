// ============================================================
// ai-assist: the only server code that talks to Google Gemini (PRODUCT-PLAN.md §7.2).
//
// POST { mode, question, case_json, results_summary, history } with the user's JWT
//   200 { text, truncated, used, limit }
//   4xx/5xx { error, message }   error: unauthorized | age | limit | bad_request | blocked | unavailable
//
// Order: signed in? -> request valid? -> quota -> Gemini. A failed Gemini call gives the quota back.
// Nothing from a prompt or an answer is logged or stored; the database only keeps a daily count.
//
// Secrets (`supabase secrets set`, or --env-file locally; see supabase/README.md):
//   GEMINI_API_KEY    required
//   GEMINI_MODEL      optional
//   AI_DAILY_LIMIT    optional, requests per user per UTC day
//   AI_DAILY_LIMIT_PRO  optional, the same for accounts on the Pro plan (default: AI_DAILY_LIMIT)
//   GEMINI_BASE_URL   tests only: a stand-in for Google
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
// ============================================================
import "./core.js";

// deno-lint-ignore no-explicit-any
const core = (globalThis as any).EulerAICore;

const DEFAULT_LIMIT = 20;
const BODY_MAX = 64_000;            // characters
const GEMINI_TIMEOUT_MS = 60_000;

const env = (k: string) => Deno.env.get(k) || "";

// Requests carry a bearer token and no cookies, so any origin may call; the token is what counts.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const fail = (status: number, error: string, message: string) => reply(status, { error, message });

function dailyLimit(name: string, fallback: number): number {
  const n = Number(env(name) || fallback);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

// Ask the auth server who this token belongs to. The anon key is a valid JWT but not a user.
async function userId(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer \S+$/.test(auth)) return null;
  const res = await fetch(env("SUPABASE_URL") + "/auth/v1/user", {
    headers: { Authorization: auth, apikey: env("SUPABASE_SERVICE_ROLE_KEY") },
  });
  if (!res.ok) return null;
  const u = await res.json();
  return typeof u?.id === "string" ? u.id : null;
}

async function rpc(name: string, args: unknown) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(name + " failed with status " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function askGemini(body: unknown): Promise<unknown> {
  const base = env("GEMINI_BASE_URL") || "https://generativelanguage.googleapis.com";
  const model = env("GEMINI_MODEL") || core.DEFAULT_MODEL;
  const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": env("GEMINI_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error("Gemini answered with status " + res.status);   // status only: the body could echo the prompt
  }
  return await res.json();
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return fail(405, "bad_request", "Use POST.");

  try {
    const uid = await userId(req);
    if (!uid) return fail(401, "unauthorized", "Please sign in to use the assistant.");

    let ask;
    try {
      const text = await req.text();
      if (text.length > BODY_MAX) return fail(413, "bad_request", "The request is too large.");
      ask = core.checkRequest(JSON.parse(text));
    } catch (e) {
      // deno-lint-ignore no-explicit-any
      return fail(400, "bad_request", (e as any)?.badRequest ? (e as Error).message : "The request is not valid JSON.");
    }

    if (!env("GEMINI_API_KEY")) {
      console.error("ai-assist: GEMINI_API_KEY is not set");
      return fail(503, "unavailable", "The assistant isn’t set up yet.");
    }

    const free = dailyLimit("AI_DAILY_LIMIT", DEFAULT_LIMIT);
    const quota = await rpc("take_ai_quota_by_plan", { p_user: uid, p_free: free, p_pro: dailyLimit("AI_DAILY_LIMIT_PRO", free) });
    const limit = quota.limit;
    if (!quota.allowed && quota.reason === "age") {
      return fail(403, "age", "The assistant is only for accounts confirmed as 18 or older.");
    }
    if (!quota.allowed) {
      return fail(429, "limit", `You’ve used today’s ${limit} assistant requests. The count resets at midnight UTC.`);
    }

    let data;
    try {
      data = await askGemini(core.geminiBody(ask));
    } catch (e) {
      console.error("ai-assist:", (e as Error).name, (e as Error).message);
      await rpc("refund_ai_quota", { p_user: uid });
      return fail(502, "unavailable", "The AI service didn’t answer. This request wasn’t counted; please try again in a minute.");
    }

    const out = core.readReply(data);
    if (out.blocked) return fail(422, "blocked", "The AI service gave no answer to this question. Try wording it differently.");
    return reply(200, { text: out.text, truncated: out.truncated, used: quota.used, limit });
  } catch (e) {
    console.error("ai-assist:", (e as Error).name, (e as Error).message);
    return fail(500, "unavailable", "Something went wrong on our side. Please try again.");
  }
});
