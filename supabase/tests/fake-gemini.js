/* A stand-in for Google's Gemini API, for tests and local demos (see ai.js).
   Prints each request as one JSON line on stdout. A marker in the user's
   question picks the behaviour: [down] = a 503, [blocked] = a safety block. */
"use strict";
const http = require("http");
const PORT = 8080;

http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => {
    let body = null; try { body = JSON.parse(b); } catch (e) { /* a health check */ }
    if (body) console.log(JSON.stringify({ url: req.url, key: req.headers["x-goog-api-key"], body }));
    const send = (code, j) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
    if (!body) return send(200, { ok: true });
    const text = JSON.stringify(body.contents || "");
    if (text.includes("[down]")) return send(503, { error: { message: "secret detail" } });
    if (text.includes("[blocked]")) return send(200, { promptFeedback: { blockReason: "SAFETY" } });
    send(200, { candidates: [{ finishReason: "STOP", content: { parts: [
      { text: "hidden thinking", thought: true }, { text: "FAKE REPLY: a shock runs right." }] } }] });
  });
}).listen(PORT, "0.0.0.0");
