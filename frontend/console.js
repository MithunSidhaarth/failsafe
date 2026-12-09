/* Failsafe console. Two drivers share one renderer:
 *   LOCAL  — the engine runs in the browser (standalone demo, works offline).
 *   LIVE   — ?live=1 connects to the backend WebSocket; the server is authoritative.
 * Expects window.FailsafeEngine for LOCAL mode. */
(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const LIVE = new URLSearchParams(location.search).get("live") === "1";

  let cellsBase = null, cellsFail = null, built = false;
  function buildGrids(n) {
    const mk = el => { el.innerHTML = ""; for (let i = 0; i < n; i++) { const c = document.createElement("div"); c.className = "cell"; el.appendChild(c); } };
    mk($("#grid-base")); mk($("#grid-fail"));
    cellsBase = $("#grid-base").children; cellsFail = $("#grid-fail").children; built = true;
  }
  function paint(cells, world) {
    for (let i = 0; i < world.length; i++) {
      const g = world[i], el = cells[i];
      const L = g.level;
      const fc = L < 55 ? "rgba(57,181,166,.80)" : L < 80 ? "rgba(227,155,45,.85)" : "rgba(224,82,62,.90)";
      let cls = "cell";
      if (g.unsafe) cls += " unsafe";
      else if (g.mode === "hold") cls += " hold";
      else if (g.mode === "envelope") cls += " env";
      el.className = cls;
      el.style.setProperty("--fill", (L / 100).toFixed(2));
      el.style.setProperty("--fc", fc);
    }
  }
  const fmt = n => Math.round(n).toLocaleString();
  function render(snap) {
    if (!built) buildGrids(snap.baseline.length);
    paint(cellsBase, snap.baseline); paint(cellsFail, snap.failsafe);
    const s = snap.stats;
    $("#m-base").textContent = fmt(s.baselineUnsafe);
    $("#m-fail").textContent = fmt(s.failsafeUnsafe);
    $("#m-red").textContent = (s.baselineUnsafe > 0 ? 100 * (1 - s.failsafeUnsafe / s.baselineUnsafe) : 0).toFixed(0) + "%";
    $("#s-forged").textContent = s.forged; $("#s-replay").textContent = s.replayed;
    $("#s-blocked").textContent = s.blocked; $("#s-honored").textContent = fmt(s.honored);
    $("#tick").textContent = "t+" + snap.tick + "s";
    $("#log").innerHTML = snap.log.map(l => {
      const col = /ATTACK/.test(l.kind) ? "brick" : (/REJECT/.test(l.kind) ? "amber" : "mist");
      return `<div class="logline"><span class="t">t+${l.t}</span><span class="${col}">${l.kind}</span>${l.gate >= 0 ? `<span class="g">#${l.gate}</span>` : ""}</div>`;
    }).join("");
  }

  let running = true;
  function bindCommon(fire) {
    $("#play").onclick = () => { running = !running; $("#play").textContent = running ? "❚❚ Pause" : "▶ Play"; };
    $("#forge").onclick = () => fire("forge");
    $("#replay").onclick = () => fire("replay");
    $("#outage").onclick = () => fire("outage");
    $("#storm").onclick = () => fire("storm");
  }

  if (LIVE) {
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host);
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.type === "state") render(m.snap); };
    const send = cmd => ws.readyState === 1 && ws.send(JSON.stringify({ cmd }));
    bindCommon(send);
    $("#reset").onclick = () => location.reload();
    document.querySelectorAll("[data-speed]").forEach(b => b.onclick = () => {});
    $("#play").textContent = "live";
  } else {
    const { Engine } = window.FailsafeEngine;
    let eng = new Engine({ seed: 7 }), speed = 2;
    bindCommon(cmd => {
      if (cmd === "forge") for (let i = 0; i < 6; i++) eng.attackForge();
      else if (cmd === "replay") for (let i = 0; i < 6; i++) eng.attackReplay();
      else if (cmd === "outage") eng.attackOutage();
      else if (cmd === "storm") eng.storm();
    });
    $("#reset").onclick = () => { eng = new Engine({ seed: Math.floor(Math.random() * 99999) }); for (let i = 0; i < 30; i++) eng.step(); render(eng.snapshot()); };
    document.querySelectorAll("[data-speed]").forEach(b => b.onclick = () => {
      speed = +b.dataset.speed;
      document.querySelectorAll("[data-speed]").forEach(x => x.classList.remove("on")); b.classList.add("on");
    });
    for (let i = 0; i < 30; i++) eng.step(); render(eng.snapshot());
    (function loop() { if (running) { let s; for (let k = 0; k < speed; k++) s = eng.step(); render(s); } requestAnimationFrame(loop); })();
    function wave() { eng.storm(); eng.attackOutage(0); eng.attackOutage(1); }
    setTimeout(wave, 1200);
    setInterval(() => { if (running) wave(); }, 11000);
    setInterval(() => { if (running) for (let i = 0; i < 3; i++) eng.attackForge(); }, 900);
  }
})();
