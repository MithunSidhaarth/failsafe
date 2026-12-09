/*
 * Failsafe backend — runs the authoritative simulation and streams it to the
 * console over WebSocket. The browser is a thin view; the city controller, the
 * Guard, and the signed black-box log all live here.
 *
 *   npm install && npm start   ->   http://localhost:8787
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const { Engine } = require("../../shared/engine.js");

const PORT = process.env.PORT || 8787;
const FRONT = path.join(__dirname, "..", "..", "frontend");
const SHARED = path.join(__dirname, "..", "..", "shared");

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

// --- static file server for the frontend -----------------------------------
const server = http.createServer((req, res) => {
  let url = req.url.split("?")[0];
  if (url === "/") url = "/index.html";
  let file = url.startsWith("/shared/")
    ? path.join(SHARED, url.replace("/shared/", ""))
    : path.join(FRONT, url);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
});

// --- one authoritative engine, broadcast to every client -------------------
const eng = new Engine({ seed: Date.now() & 0xffff });
const wss = new WebSocketServer({ server });

wss.on("connection", ws => {
  ws.send(JSON.stringify({ type: "state", snap: eng.snapshot() }));
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    // commands from the console are DEMO controls, not city commands — they
    // only inject attacks or weather, never bypass the Guard.
    if (m.cmd === "forge") eng.attackForge();
    else if (m.cmd === "replay") eng.attackReplay();
    else if (m.cmd === "outage") eng.attackOutage(m.zone);
    else if (m.cmd === "storm") eng.storm();
  });
});

setInterval(() => {
  const snap = eng.step();
  const msg = JSON.stringify({ type: "state", snap });
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
}, 500);

server.listen(PORT, () => console.log(`Failsafe backend on http://localhost:${PORT}`));
