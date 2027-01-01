/* ============================================================
   caselink.js: deep links that open a case in the lab.

   Two forms:

     lab.html?case=cases/sod.json#shocktube
         A case file from this site. Only paths under cases/ ending in
         .json are accepted: never another origin, never ../, so a link
         can't make the lab fetch something it shouldn't. Needs http(s);
         over file:// the browser refuses the fetch and the lab says so.

     lab.html#shocktube&c=<base64url JSON>
         The case itself, inside the link. It sits after the #, which
         browsers never send to the web host, so the settings stay on
         the visitor's computer. Works everywhere, file:// included.
         Tutorials and calculators build these with caseLinkHref().
         The older form lab.html?c=<base64url JSON>#shocktube is still
         read, so links shared before January 2027 keep working.

   This file only decodes the link. The case it yields is untrusted input:
   the lab passes it through case.js's normalizeCase, which validates it
   exactly like a case loaded from disk.

   UI layer: no math, no DOM access, no dependencies. Browser global
   CaseLink plus a CommonJS export so test.js can check it.
   ============================================================ */
(function (root) {
  "use strict";

  const CASE_PATH_RE = /^cases\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;   // same site, cases/ only
  const MAX_INLINE_CHARS = 16000;   // keeps links shareable; real cases are far smaller

  // ---------- base64url of UTF-8 text (TextEncoder + btoa exist in browsers and Node >= 16) ----------
  function toBase64Url(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function fromBase64Url(s) {
    if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("the link's case data is not valid base64url.");
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    let bin;
    try { bin = atob(b64); } catch (e) { throw new Error("the link's case data is not valid base64url."); }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (e) { throw new Error("the link's case data is not valid UTF-8."); }
  }

  // Encode a case object as the value of c=
  function encodeCase(caseObj) {
    return toBase64Url(JSON.stringify(caseObj));
  }

  // "lab.html#kind&c=…": prefix is the path to lab.html from the calling page ("" or "../").
  function caseLinkHref(caseObj, prefix) {
    return (prefix || "") + "lab.html#" + (caseObj && caseObj.kind || "") + "&c=" + encodeCase(caseObj);
  }

  // Read a page's query string ("?case=…", old "?c=…") and fragment ("#kind&c=…"). A case in the fragment wins. Returns
  //   null                              no case in the link
  //   { source: "file", path }          fetch this same-site path, then validate
  //   { source: "inline", data }        the decoded (still unvalidated) case object
  // and throws an Error with a readable message for a malformed link.
  function parseCaseLink(search, hash) {
    const q = new URLSearchParams(search || ""), at = (hash || "").indexOf("&");
    const inHash = at < 0 ? null : new URLSearchParams(hash.slice(at + 1)).get("c");
    const path = inHash != null ? null : q.get("case"), inline = inHash != null ? inHash : q.get("c");
    if (path != null && inline != null) throw new Error("use either ?case= or ?c=, not both.");
    if (path != null) {
      if (!CASE_PATH_RE.test(path)) throw new Error("?case= must name a file in cases/ ending in .json, e.g. cases/sod.json.");
      return { source: "file", path };
    }
    if (inline != null) {
      if (inline.length === 0) throw new Error("the link's case data (c=) is empty.");
      if (inline.length > MAX_INLINE_CHARS) throw new Error("the case in this link is too large (over " + MAX_INLINE_CHARS + " characters).");
      let data;
      try { data = JSON.parse(fromBase64Url(inline)); }
      catch (e) { throw new Error(e instanceof SyntaxError ? "the link's case data is not valid JSON." : e.message); }
      if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("the link's case data must be a JSON object.");
      return { source: "inline", data };
    }
    return null;
  }

  const api = { parseCaseLink, encodeCase, caseLinkHref, CASE_PATH_RE, MAX_INLINE_CHARS };
  root.CaseLink = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
