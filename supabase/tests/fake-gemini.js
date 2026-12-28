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
    if (body.generationConfig && body.generationConfig.responseMimeType === "application/json") {
      // [bad] = a setup the browser must refuse
      const setup = text.includes("[bad]") ? { case: { kind: "facility", driver: "He", driven: "Ar", p4: -1, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 }, note: "x" }
        : { case: { kind: "facility", name: "He to Ar", driver: "He", driven: "Ar", p4: 1e6, T4: 300, p1: 5e3, T1: 300, L4: 3, L1: 6 },
            targets: { T5: 1500 }, note: "FAKE REPLY: assumed room temperature and a 3 m driver." };
      return send(200, { candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(setup) }] } }] });
    }
    send(200, { candidates: [{ finishReason: "STOP", content: { parts: [
      { text: "hidden thinking", thought: true }, { text: "FAKE REPLY: a shock runs right." }] } }] });
  });
}).listen(PORT, "0.0.0.0");
