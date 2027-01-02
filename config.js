/* ============================================================
   config.js: public site configuration and feature flags.

   Everything here is PUBLIC by design and ships to every browser:
   - SUPABASE_URL and SUPABASE_ANON_KEY identify the project; Row Level
     Security on every table is what protects the data.
   - NEVER put the service_role key, the Gemini key or anything from a
     .env file here. Those live only in Supabase Edge Function secrets.

   With the flags off the site is the plain static lab:
   no network calls, nothing to log in to. Pages must keep working with
   the flags off, with the backend down, and over file:// (PRODUCT-PLAN.md §2).

   Exposes one frozen global, EULERLAB_CONFIG (a distinctive name, so it
   cannot collide with another script's top-level const; CLAUDE.md §8.12),
   plus a CommonJS export for Node.
   ============================================================ */
(function (root) {
  "use strict";

  const config = Object.freeze({
    SUPABASE_URL: "https://ienzyjhozgygdgdjvdgj.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_HMICeG3j6F6LhAgiXjV8qw_-we1V4Aa",   // the publishable key: public by design
    ACCOUNTS_ENABLED: true,    // login, cloud-saved projects (Phase 2)
    AI_ENABLED: false,         // the Ask AI panel (Phase 3)
  });

  root.EULERLAB_CONFIG = config;
  if (typeof module !== "undefined" && module.exports) module.exports = config;
})(typeof globalThis !== "undefined" ? globalThis : this);
